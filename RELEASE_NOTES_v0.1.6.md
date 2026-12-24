# v0.1.6

## 病灶

v0.1.5 的宿主模块定位用的是 `D:/deepseek/resources/app/dsh/node_modules`。**这条路径从来不存在**。

宿主是 Electron 打包应用，运行时模块根在

```
D:/deepseek/resources/app.asar/dsh/node_modules
```

`app.asar` 是**归档文件**，不是目录：普通 node 进程的 `fs` 只能看到这一个文件，看不到归档内部；Electron 运行时把 asar 挂成虚拟目录树，能直接穿透。

后果是宿主模块定位**永远失败** → `loadHostHttpProxy()` 返回 undefined → 插件退化成「只修环境变量」：

- `process.env.NO_PROXY` 确实被写对了，Node 内建 fetch 与 spawn 出来的子进程受益；
- 但**宿主 fetch 用的 undici 全局 dispatcher 从来没被换过** —— 宿主自己的 `dsh-http-proxy` 那条路由仍在按旧策略把厂商域名送进本地代理。

也就是说：这个插件装上去、`tool_vendor_bypass_status` 也能报「已生效」，但**它没有真正修好宿主进程里那条路径**。

## 用户会看到的症状（假如没有这一版）

- 插件提示「厂商 API 直连已生效」，实际宿主进程仍走 DevSidecar 代理；
- `dsh-llm` 直连厂商域名仍报 `Connection error.`；
- workbuddy shim 仍报 `502 workbuddy upstream server (http 0): transport error: TypeError: fetch failed`；
- 诊断工具里 `hostProxyFound: false`。

## 改了什么

1. **新增 `hostPathExists()`**（`src/host.ts`）：判断一个路径在**宿主运行时**是否存在。路径落在某个 `.asar` 归档里时，归档文件本身存在即判定该路径在宿主运行时可见。
2. **新增 `HOST_MODULES_CANDIDATES`**：宿主模块根候选表，优先 `resources/app.asar/dsh/node_modules`，再退回未打包布局 `resources/app/dsh/node_modules`、`resources/app/node_modules`；`locateHostModulesRoot()` 改为遍历该表。
3. **`import()` 改用 `pathToFileURL(resolved).href`**：`file://D:/...`（双斜杠）在 Electron 下是「主机名为空」的怪 URL，三斜杠才是标准形式。
4. **去掉 `@deepseek-ai/cordis` 的类型依赖**：宿主是打包应用，cordis 的类型定义只存在于运行时 asar 里，**不在任何 `.d.ts` 里**（`@deepseek-ai/cordis` 没有 types 入口）。原来 `import type { Context } from "@deepseek-ai/cordis"` 会让 `tsc` 报 TS2307，**`lib/` 根本重建不出来**。现在改为本包自带的最小结构类型（`src/ctx-types.ts`：`PluginContext` / `PluginLogger` / `PluginToolsService` / `ProfileContext`）。
5. **`probeRoutes()` 不再是空桩**：原来 `return []`（诊断探针函数形同虚设），现在实现与 `collectDiagnostics()` 内部一致的判定逻辑，`collectDiagnostics()` 改为复用它，避免两份实现漂移。
6. **集成验证脚本会自己换宿主重跑**（`scripts/verify-integration.mjs`）：普通 node 读不到 asar 内部，脚本检测到不是 Electron 时，用 `ELECTRON_RUN_AS_NODE=1 "D:/deepseek/DeepSeek Harness.exe"` 重跑自己，从而拿到归档里**真实的** `dsh-http-proxy` 与 undici。
7. 自检脚本 `scripts/verify.mjs` 的宿主路径同步改成 `app.asar` 布局，并新增 2 条 asar 感知断言。
8. 顺手清掉仓库里的垃圾目录 `%SystemDrive%/`（Windows 环境变量未展开产生的），并把 `.local/`、`%SystemDrive%/` 写进 `.gitignore`。

## 怎么验证

```bash
cd plugins/dsh-vendor-bypass
npm test    # verify 84/84 通过 + 集成验证全部通过
```

集成验证（用宿主自己的 Electron 在 node 模式下跑，真实 asar 里的 dsh-http-proxy + undici）：

```
=== 修复前（宿主启动时的坏状态）===
PASS  修复前厂商域名确实全部被代理（复现本机 bug）  — 7/7
PASS  修复前 GitHub / npm 确实走代理  — 4/4

=== 修复后 ===
PASS  修复后厂商域名全部直连  — 仍被代理: 无
PASS  修复后 GitHub / npm / OpenAI 仍走代理  — 不再代理: 无
PASS  global dispatcher 已换成策略 agent  — Agent
PASS  process.env.NO_PROXY 已含厂商清单

全部通过
```

## 怎么装

本包**不发 npm**，安装入口是 GitHub 仓库：

```bash
git clone https://github.com/nevercanner/dsh-vendor-bypass.git
cd dsh-vendor-bypass && git checkout v0.1.6
```

在本机把插件目录接进 profile（`C:\Users\<user>\.dsh\profiles\desktop\cordis.patch.yml`）：

```yaml
- id: dsh-vendor-bypass
  name: "@dsh-external/dsh-vendor-bypass"
  config: {}
```

运行时热更新（无需重启宿主）：

```
dev_uninject_plugin match=dsh-vendor-bypass
dev_inject_plugin dir=D:/桌面/_audit/repos/dsh-vendor-bypass
```

## 兼容说明

- **不改宿主 asar**，只读宿主已有的模块。
- 本版本仅修本插件自身的定位与类型依赖问题，不改 `dsh-http-proxy` 的行为。
- 若你的宿主不是 Electron 打包布局（例如从源码跑 dsh），`HOST_MODULES_CANDIDATES` 的第二、三个候选会命中，行为与旧版一致。
