# v0.1.7

## 病灶

v0.1.6 修好了「宿主模块在 `app.asar` 里」这件事，但只修了**一条**路径：`installAnchor`。

`locateHostModulesRoot()` 还有一条 argv 兜底分支，它把 `process.argv` 里的每一项都当成「installAnchor 形状」来换算，而换算规则是「`dirname` 往上**固定三层**再拼一个 `node_modules`」。这条规则只对 installAnchor 成立，对 argv 里的其它路径全歪：

- `argv[1]` = `D:\deepseek\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\index.js` → 固定三层正好停在 `node_modules` → 再拼一个 → `...\node_modules\node_modules`（**不存在**）→ 兜底定位失败；
- `argv[3]` = `C:\Users\HUAWEI\.dsh\profiles\desktop` → 往上三层停在 `C:\Users\HUAWEI` → 拼出 `C:\Users\HUAWEI\node_modules` —— **一个真实存在但完全无关的目录**，一旦命中就会把宿主模块定位到错误的地方。

也就是说：**宿主没给 installAnchor（或 installAnchor 认不出）时，这条兜底分支要么认不出、要么认错**，两种情况都让 `loadHostHttpProxy()` 返回 undefined，插件退化成「只修环境变量」，宿主 fetch 的 undici dispatcher 不会被换。

## 用户会看到的症状（假如没有这一版）

- 诊断里 `hostProxyFound: false`，插件只改 `process.env.NO_PROXY`；
- 宿主进程里厂商域名仍走 DevSidecar 代理，`dsh-llm` 报 `Connection error.`；
- workbuddy shim 报 `502 workbuddy upstream server (http 0)`。

## 改了什么

1. **新增并导出 `modulesRootFromPath(p)`**（`src/host.ts`）：按路径里**最后一个** `node_modules` 段认出模块根（`resolve(p).split(/[\\/]/)` 后从后往前找），路径里没有 `node_modules` 段时返回 `undefined`。
2. **`resolveHostModulesRoot(installAnchor)`** 改用 `modulesRootFromPath` + `hostPathExists` 校验，不再用「固定三层」。installAnchor 与 argv[1] 两种形状现在收敛到同一个模块根。
3. **`locateHostModulesRoot()` 的 argv 兜底**改为逐项 `modulesRootFromPath(arg)` + `hostPathExists` 命中即返回；profile 目录这类不含 `node_modules` 段的路径被直接跳过，不会再产出 `C:\Users\<user>\node_modules` 这种假命中。
4. `src/index.ts` re-export 增列 `modulesRootFromPath`。
5. `scripts/verify.mjs` 新增 4 条回归断言：argv[1] 形状认出的模块根正确、profile 目录认不出、installAnchor 与 argv[1] 认出一致、旧算法对照（证明旧算法确实歪）。
6. 产物同步重建：`lib/`（tsc）与 `dist/index.js`（esbuild bundle）。

## 怎么验证

```bash
cd plugins/dsh-vendor-bypass
npm test    # verify 88/88 通过 + 集成验证全部通过
```

集成验证（宿主自己的 Electron 在 node 模式下重跑，真实 asar 里的 `dsh-http-proxy` + undici）：

```
=== 修复前（宿主启动时的坏状态）===
PASS  修复前厂商域名确实全部被代理（复现本机 bug）  — 7/7
PASS  修复前 GitHub / npm 确实走代理  — 4/4

=== 应用插件 ===
  清单 26 条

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
cd dsh-vendor-bypass && git checkout v0.1.7
```

profile 的 `cordis.patch.yml`：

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
