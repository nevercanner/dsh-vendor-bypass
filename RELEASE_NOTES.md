## 病灶

DevSidecar 本地代理（`HTTP_PROXY=http://127.0.0.1:31181`）把**所有**厂商 API 流量一起劫持走，代理侧间歇 `read ECONNRESET`。因为厂商 API 和 GitHub 走的是同一条代理链，所以一次代理抖动同时产出两个报错：

- `Connection error.` —— `dsh-llm` 直连厂商域名的路径
- `502: {"message":"workbuddy upstream server (http 0): transport error: TypeError: fetch failed"}` —— workbuddy 的 loopback OpenAI 兼容 shim 路径（`result.status === 0` → 消息里拼出 `(http 0)`）

**为什么上一次"专门修过"还是会复发**：那次修的是注册表 `HKCU\Environment` 里的 `NO_PROXY`（那份清单确实写进去了），但 Windows 只在 **explorer.exe 启动那一刻**把 `HKCU\Environment` 读进环境块，之后所有新进程从 explorer 继承。修复写进去时 explorer 早就在跑了 —— **注册表里的修复从未到达任何进程**，宿主运行时的 `NO_PROXY` 始终只有默认 5 条（`localhost,127.0.0.1,::1,*.local,[::1]`），厂商域名全部走代理。

顺带一提：DevSidecar 自己的 `proxy.excludeIpList`（含 `*.tencent.com` / `*.deepseek.com` / `*.cn`）**只用来拼 Windows 系统代理的排除列表**，对读环境变量的 Node 程序完全无效。

## 改了什么

新增插件包 `@dsh-external/dsh-vendor-bypass`，**profile 级装配**（每次宿主启动自动加载）：

1. 在插件 `apply` 阶段把 26 条厂商 bypass 清单（`copilot.tencent.com`、`www.codebuddy.cn`、`www.workbuddy.ai`、`api.deepseek.com`、`api.moonshot.cn`、`api.kimi.com`、`open.bigmodel.cn`、`api.minimaxi.com` 等）合并进 `NO_PROXY` / `no_proxy`；
2. 调用**宿主自己的** `@deepseek-ai/dsh-http-proxy` 的 `installProxyFromEnvironment` 重装全局 undici dispatcher —— 必须走宿主那份，才能拿到宿主那份 undici（8.12.4），插件自己 `import('undici')` 改的是另一个实例，对宿主 fetch 无效；
3. 用宿主 `dsh-launch-environment` 重建环境快照（`installProxyFromEnvironment` 收的是 snapshot 对象，不是普通 env 对象）。

**厂商 API 直连，GitHub / npm / api.openai.com 继续走代理** —— DevSidecar 只为解决 GitHub 网络问题而存在，不该再碰厂商。

因为落在 profile 插件里，所以：**不依赖启动方式、不依赖重启 explorer.exe、不依赖手动改注册表**。

附带一个诊断工具 `tool_vendor_bypass_status`，随时能看当前生效的路由（哪些厂商直连、哪些对照站点还走代理）。

## 怎么验证

```bash
npm test          # verify 57/57 + verify-integration 全通过
```

- `npm run verify` —— 清单解析/去重/保留顺序、厂商域名全命中、GitHub/npm/OpenAI **不**命中、子域与兄弟域区分、`*` 全绕过、带端口匹配、环境变量写入与 restore、`applyVendorBypass` 端到端、环境快照契约、宿主模块定位、与 `D:\deepseek\dsh-no-proxy.txt` 一致性；外加两条针对本轮 fiber failed 真因的断言（`export const inject = ['tools']` 存在、`render` 写在 `output` 块内）。
- `npm run verify:integration` —— 用宿主真实 `dsh-http-proxy` + undici 8.12.4 跑：**修复前**厂商 7/7 走代理（复现 bug），**修复后**厂商 7/7 直连、对照 4/4 仍走代理、全局 dispatcher 已换成策略 Agent、`process.env.NO_PROXY` 已含厂商清单。

运行中的宿主实测（`verify_host_routes` 探针）：

```
厂商 7/7  proxied=false   ← 直连
对照 3/3  proxied=true  → http://127.0.0.1:31181   ← GitHub / npm / OpenAI 仍走代理
```

## 怎么装

**本包没有发布到 npm**（`@dsh-external/*` 整个 scope 在 npm 上都是 404），
分发方式是 GitHub Release。两种拿法：

```bash
# A. 源码（含 src/，需要自己 build）
git clone https://github.com/nevercanner/dsh-vendor-bypass.git
cd dsh-vendor-bypass && npm install && npm run build

# B. Release 源码包（已含编译好的 lib/，不用 build）
gh release download v0.1.1 --repo nevercanner/dsh-vendor-bypass --pattern '*.tar.gz'
tar xzf dsh-vendor-bypass-*.tar.gz
```

放进 profile 的 `package.json` dependencies + `dsh.profile.bundles`：

```json
"dependencies": {
  "@dsh-external/dsh-vendor-bypass": "link:<你的路径>/dsh-vendor-bypass"
},
"dsh": { "profile": { "bundles": ["@dsh-external/dsh-vendor-bypass"] } }
```

然后重启宿主（或 `dev_reload_package`）。用 `tool_vendor_bypass_status` 复查。

## v0.1.6：宿主模块在 app.asar 里（0.1.5 的路径全是旧的）

v0.1.5 的宿主模块定位用的是 `D:/deepseek/resources/app/dsh/node_modules`。**这条路径从来不存在**：宿主是 Electron 打包应用，运行时模块根在

```
D:/deepseek/resources/app.asar/dsh/node_modules
```

`app.asar` 是一个**归档文件**，不是目录。普通 node 进程的 `fs` 只能看到这一个文件，看不到归档内部；Electron 运行时则把 asar 挂成虚拟目录树，能直接穿透。

所以 v0.1.5 的行为是：宿主模块定位**永远失败** → `loadHostHttpProxy()` 返回 undefined → 插件退化成"只修环境变量"，宿主 fetch 的 dispatcher 从没被换过。

v0.1.6 的改法：

1. 新增 `hostPathExists()`：路径落在某个 `.asar` 归档里时，**归档文件本身存在**就判定该路径在宿主运行时可见。
2. 宿主模块根候选表 `HOST_MODULES_CANDIDATES` 优先 `resources/app.asar/dsh/node_modules`，再退回未打包布局。
3. `import()` 改用 `pathToFileURL(resolved).href`（双斜杠 `file://D:/...` 在 Electron 下是主机名为空的怪 URL，三斜杠才标准）。
4. 集成验证脚本改成**用宿主自己的可执行文件在 node 模式下重跑自己**（`ELECTRON_RUN_AS_NODE=1 "DeepSeek Harness.exe"`），这样才拿得到归档里真实的 `dsh-http-proxy` 与 undici。

验证结果：修复前 7/7 厂商域名被代理（复现本机 bug）→ 修复后 0/7 被代理，GitHub / npm / api.openai.com 仍 4/4 走代理，全局 dispatcher 确认为 `Agent`。

## 修 bug 时踩到的两个宿主契约（已写进回归测试）

- cordis 插件里访问 `ctx.tools` **必须**先 `export const inject = ['tools']`，否则 fiber 直接 FAILED：`Error: cannot get property "tools" without inject`。
- 宿主的工具定义形状是 `output: { schema, render }` + 顶层 `execute`（`render` 在 `output` **里面**）。放错层级会 FAILED：`TypeError: tool "..." must declare output { schema, render, presentationMeta? }`。

## v0.1.7：兜底定位分支（argv 兜底）修好

v0.1.6 只修了 `installAnchor` 这一条路径；`locateHostModulesRoot()` 的 argv 兜底仍把 `process.argv` 里的每项当 installAnchor 形状，用「`dirname` 往上固定三层再拼 `node_modules`」换算 —— 对 `argv[1]`（`.../node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js`）会拼出 `node_modules/node_modules`（不存在），对 profile 目录 `C:\Users\<user>\.dsh\profiles\desktop` 会拼出 `C:\Users\<user>\node_modules`（真实存在但完全无关）。

v0.1.7 的改法：新增 `modulesRootFromPath(p)` —— 按路径里**最后一个** `node_modules` 段认出模块根，没有该段就返回 `undefined`；`resolveHostModulesRoot()` 与 argv 兜底都改用它，并保留 `hostPathExists` 校验。installAnchor 与 argv[1] 两种形状现在收敛到同一个模块根，profile 路径不再产生假命中。

验证：`npm test` → verify 88/88 通过；集成验证（宿主真实 asar 模块）修复前 7/7 厂商域名被代理，修复后 0/7，GitHub/npm/api.openai.com 仍 4/4 走代理，全局 dispatcher 确认为 Agent。

## v0.1.8：新增「不写注册表」回归测试

v0.1.5 之前的实现曾把厂商绕过清单写进 `HKCU\Environment\NO_PROXY`，而那份修复从未到达任何进程（Windows 只在 explorer 启动时读一次注册表）。现行实现（v0.1.6/v0.1.7）改为在宿主进程内直接注入 `process.env.NO_PROXY` + 重装 undici dispatcher，但此前没有测试钉住「不写注册表」这个承诺 —— 一旦有人把清单写回注册表，现有测试全绿都不会报警。

v0.1.8 新增 `scripts/verify-no-registry.mjs` 三层回归：

1. **静态层**：词法级剥离注释（保留字符串字面量）后扫描 `src/`、`lib/`、`dist/index.js`，禁止出现 `reg.exe` / `setx` / `HKEY_*` / `HKCU` / `HKLM` / `child_process` 等注册表写入形态；注释里提到这些词允许（病灶说明需要），字符串里的必须拦住。
2. **行为层**：子进程跑插件真实 `apply`，前后快照注册表 `HKCU\Environment\NO_PROXY`，要求存在性与值逐字一致。
3. **端到端层**：注册表里没有 `NO_PROXY` 时，冷启动子进程跑 `apply`，要求子进程仍拿到完整厂商清单且注册表全程零变化 —— 证明直连能力与注册表完全无关。

`package.json` 新增 `verify:no-registry` 脚本，`npm test` 链已纳入。实测 `verify:no-registry` 27/27 通过。
