# v0.1.8

## 病灶

本插件的实现在 v0.1.5 之前，厂商绕过清单的送达路径依赖注册表：写进 `HKCU\Environment\NO_PROXY`，指望新进程从 explorer 继承。但 Windows 只在 explorer.exe 启动那一刻读入 `HKCU\Environment`，已运行的宿主进程从不重读 —— 那份注册表里的修复从未到达任何进程，厂商域名照样被 DevSidecar 代理劫持（症状：`Connection error.` / `502 workbuddy upstream server (http 0)`）。

虽然现行实现（v0.1.6/v0.1.7）已经改为在宿主进程内直接注入 `process.env.NO_PROXY` + 重装 undici dispatcher，但**没有任何回归测试把这些承诺钉死**。一旦有人（或后续重构）把清单写回注册表，或新增 `child_process` 调用去改注册表，现有 `verify.mjs` / `verify-integration.mjs` 全都不会报警 —— 它们只验证「厂商域名能直连」，不验证「直连能力是怎么送达的」。

## 用户会看到什么症状（假如没有这一版）

- 维护者改代码时把绕过清单写进注册表，或引入 `child_process` 调 `reg.exe` / `setx`，`npm test` 依然全绿，问题被静默埋进去；
- 只有等下一次真机故障（宿主 NO_PROXY 没生效）才会被发现，且复盘成本高。

## 改了什么

1. **新增 `scripts/verify-no-registry.mjs`**，三层回归把「不写注册表」钉死：
   - **静态层**：词法级剥离注释（保留字符串字面量）后，扫描 `src/`、`lib/`、`dist/index.js`，禁止出现任何注册表写入形态（`reg.exe`、`reg add/delete/import`、`setx`、`HKEY_*`、`HKCU`/`HKLM`、`Environment\NO_PROXY`、`child_process`、PowerShell 注册表 cmdlet）。注释里提到这些词允许（病灶说明需要），字符串里的则必须拦住。
   - **行为层**：在子进程里跑插件真实 `apply`，**前后**快照注册表 `HKCU\Environment\NO_PROXY`，要求存在性与值逐字一致。
   - **端到端层**：注册表里没有 `NO_PROXY` 时，冷启动子进程跑 `apply`，要求子进程 `NO_PROXY` 仍拿到完整厂商清单，且注册表全程零变化 —— 证明直连能力与注册表完全无关。
2. `package.json` 新增脚本 `verify:no-registry`，`npm test` 链改为 `verify && verify:integration && verify:no-registry`。
3. 产物无需重建：未改运行时代码，`lib/` 与 `dist/` 不变（静态层测试会重新扫描它们，确认仍干净）。

## 怎么验证

```bash
cd plugins/dsh-vendor-bypass
npm test    # 三段全绿：verify + verify:integration + verify:no-registry
```

`verify:no-registry` 实测输出：

```
--- 静态层：源码与产物里没有注册表写入 ---
PASS  src/*.ts / lib/*.js / dist/index.js 不含注册表写入形态（11 个文件）
--- 安装与发布入口：脚本里没有改注册表的命令 ---
PASS  package.json 的 scripts 不含 reg / setx 调用
PASS  npm test 链包含不写注册表的回归脚本
--- 行为层：跑插件的 apply，注册表前后完全一致 ---
PASS  apply 后子进程 NO_PROXY 已含全部厂商清单（直连能力成立）— 条目 26 条
PASS  注册表快照前后完全一致（一旦写注册表必失败）
--- 端到端层：注册表为空时，冷启动子进程仍直连 ---
PASS  注册表里没有 NO_PROXY 时，子进程仍能拿到完整厂商清单 — 条目 26 条
PASS  冷启动全过程注册表零变化
27/27 通过
```

## 怎么装

本包**不发 npm**，安装入口是 GitHub 仓库：

```bash
git clone https://github.com/nevercanner/dsh-vendor-bypass.git
cd dsh-vendor-bypass && git checkout v0.1.8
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
