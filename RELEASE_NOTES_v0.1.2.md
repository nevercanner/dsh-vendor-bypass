# Release notes — dsh-vendor-bypass v0.1.2

## 病灶

DSH 桌面端上，厂商 API（腾讯 `copilot.tencent.com`、CodeBuddy `www.codebuddy.cn`、DeepSeek、Moonshot、Kimi、智谱、WorkBuddy 等）本来该直连，实际却被 DevSidecar 的 `HTTP_PROXY=http://127.0.0.1:31181` 劫持。DevSidecar 的 DNS speed-test + 预置 IP 会让长连接间歇 `read ECONNRESET`，于是同一个病灶以两种文案报出来：

- `Connection error.`（dsh-llm 直接打厂商域名时）
- `502 {"message":"workbuddy upstream server (http 0): transport error: TypeError: fetch failed"}`（workbuddy loopback OpenAI shim 转发时，`status===0` → ` (http 0)`）

之前那次"修复"只改了 `HKCU\Environment` 的 NO_PROXY。但 Windows 只在 **explorer.exe 启动那一刻**读一次 `HKCU\Environment`，之后所有新进程都从 explorer 继承那份旧环境块 —— 所以注册表里的修复从来没到达任何进程，restart 一下就复发。

## 用户会看到什么症状

- 偶发 `Connection error.`，单条可挂 89–320 秒
- 偶发 `502 workbuddy upstream server (http 0)`
- 两者总是一起出现（同一个代理故障的两种表现）
- 重启 DSH 依旧复发

## 改了什么

### v0.1.2（本次）

**修一个让 `link:` 安装后直接 import 失败的依赖分类错误。**

v0.1.1 把 `@deepseek-ai/schemastery` 放在 `peerDependencies`，但 `src/index.ts:40` 真的 import 了它
（`import z from '@deepseek-ai/schemastery'`）—— 它是运行时真依赖，不是宿主提供的能力。
DSH profile 用的正是 `link:` 软链安装，npm install <本地目录> 建的是软链，
ESM 从软链指向的真实路径解析依赖，而那个目录没有 node_modules，
于是 `lib/index.js` import schemastery 直接 `ERR_MODULE_NOT_FOUND`：

```
Cannot find package '@deepseek-ai/schemastery' imported from .../lib/index.js
```

现已改成 `dependencies`，npm 装的时候一定会带上。verify.mjs 新增 5 条断言锁住依赖分类（61 → 66）。

**修一个会让冷启动彻底失效的装配缺陷（v0.1.1 引入的那条线）。** v0.1.0 只在「运行时注入」时有效；重启 DSH 冷启动时，profile 装配器会把整条 bundle 跳过：

```
dsh: skipping profile bundle "@dsh-external/dsh-vendor-bypass":
Error: dsh: profile bundle "@dsh-external/dsh-vendor-bypass" declares no dsh.bundle in its package.json
```

原因在 `dsh-app-boot/lib/index.js:1024` 的 `loadProfileDirectory`：装配器逐个读 bundle 包自己的 `package.json`，要求有 `dsh.bundle` 字段，才知道用哪个 patch 文件把它挂进 loader。缺这个字段 = 整条 bundle 不加载。

修法：

- `package.json` 加 `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }`，`files` 收录 `cordis.patch.yml`
- 新增 `cordis.patch.yml`（`- insert: [- id: dsh-vendor-bypass, name: '@dsh-external/dsh-vendor-bypass', config: {}]`），与 `dsh-super-injector` 的写法一致
- `scripts/verify.mjs` 新增 5 条断言锁住这个契约（57 → **61 条**）

### v0.1.0

插件本体：

- 内置 26 条厂商 bypass 清单（与 `D:\deepseek\dsh-no-proxy.txt` 一致），与系统已有 NO_PROXY 条目**合并去重**，既有条目优先
- 通过 `ctx.get('profileContext').installAnchor` 定位宿主模块根，用宿主自己的 `@deepseek-ai/dsh-http-proxy` 的 `installProxyFromEnvironment()` 换掉全局 undici dispatcher
  —— 不自己 `import('undici')`：宿主树是 undici 8.11.2，profile 树是 7.30.1，两份实例，改错那份对宿主 fetch 无效
- 只把**厂商域名**排除出代理；GitHub / npm registry / api.openai.com 等仍走 DevSidecar（这正是装 DevSidecar 的目的）
- 注册为 profile bundle + `cordis.patch.yml`，**冷启动自动装配**，不依赖 explorer.exe 重启、不依赖任何特定启动脚本
- 诊断工具 `tool_vendor_bypass_status`：实时报告哪些厂商域名直连、哪些站点仍走代理

## 怎么验证

```bash
npm test        # verify.mjs 61/61 + verify-integration.mjs 全通过
```

**冷启动验收（独立新进程跑真实冷启动路径）：**

```bash
node D:\deepseek\coldstart-acceptance.mjs
```

该脚本会**先把环境重置成未修复状态**（`NO_PROXY` 只有默认 5 条，模拟 explorer.exe 继承下来的旧环境块），再跑 `runProfile({ environment: loadLayeredEnv('dsh'), profile: 'desktop' })`。实测输出：

```
冷启动前 process.env.NO_PROXY = localhost,127.0.0.1,::1,*.local,[::1]          ← 5 条
冷启动后 process.env.NO_PROXY = ...（26 条完整厂商清单）                          ← 插件自己写上去的
PASS  loader 里有 dsh-vendor-bypass 条目  — entry id=include:dsh-vendor-bypass
PASS  dsh-vendor-bypass fiber 为 active  — state=2
PASS  厂商全部直连  — 7/7
PASS  对照全部仍走代理  — 3/3   (→ http://127.0.0.1:31181)
PASS  GET https://copilot.tencent.com/ 可达  — HTTP 200
PASS  GET https://www.codebuddy.cn/ 可达  — HTTP 200
PASS  GET https://api.deepseek.com/models 可达  — HTTP 401
```

运行中宿主里也可以随时查：

```
tool_vendor_bypass_status
```

## 怎么装

**注意：本包没有发布到 npm**（`@dsh-external/*` 整个 scope 在 npm 上都不存在，
`npm view @dsh-external/dsh-vendor-bypass` 返回 404）。分发方式是 GitHub Release。

```bash
git clone https://github.com/nevercanner/dsh-vendor-bypass.git
cd dsh-vendor-bypass && npm install && npm run build
```

或者直接用 Release 的源码包（已含编译好的 `lib/`，不用 build）：

```bash
gh release download v0.1.1 --repo nevercanner/dsh-vendor-bypass --pattern '*.tar.gz'
tar xzf dsh-vendor-bypass-*.tar.gz
```

然后在 `C:\Users\HUAWEI\.dsh\profiles\desktop\package.json` 加：

```json
"dependencies": {
  "@dsh-external/dsh-vendor-bypass": "link:<你的路径>/dsh-vendor-bypass"
},
"dsh": { "profile": { "bundles": ["@dsh-external/dsh-vendor-bypass"] } }
```

重启 DSH 即生效 —— 厂商 API 不走 DevSidecar 代理（直连网络），GitHub / npm registry 等仍走 DevSidecar。

### 为什么用 `link:` 而不是 `npm install <tarball>`

`npm install <本地目录>` 建的是**软链**，ESM 会从软链指向的真实路径解析依赖。
v0.1.1 之前 `@deepseek-ai/schemastery` 被放在 `peerDependencies` 里，
从软链真实路径解析时找不到它 → `ERR_MODULE_NOT_FOUND`。
v0.1.1 已把它改成 `dependencies`，装的时候一定会被带上。
