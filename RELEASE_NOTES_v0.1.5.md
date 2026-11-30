# v0.1.5

## 病灶

v0.1.4 修掉了「工具返回值不是无损 JSON」的生产侧根因（`proxy: undefined` 导致宿主 JSON round-trip 校验失败），但**没有把这条约束固化成断言**。当时是靠一个临时探针脚本手工验证 `lossless: true`，仓库自检 `npm test` 里没有任何一条用例能拦住回归——任何人下次在 `ProbeResult` 里再塞一个可能为 `undefined` 的可选键，`tool_vendor_bypass_status` 会再次直接失败，而自检依然全绿。

## 用户会看到的症状（假如没有这一版）

`tool_vendor_bypass_status` 调用报 `value is not lossless JSON`，诊断工具不可用，无法确认厂商域名是否真的绕过了代理。

## 改了什么

`scripts/verify.mjs` 的「运行期诊断探针」小节新增 12 条断言，覆盖全部 5 条产出路径（成功 / 厂商泄漏 / 未执行 / 只修 env / 对照被绕过）：

- **无损 JSON round-trip**：`JSON.stringify(JSON.parse(JSON.stringify(v))) === JSON.stringify(v)`，逐条路径校验。
- **探针键形状统一**：每条探针的键只能是 `bypassed,proxied,url` 或 `bypassed,proxied,proxy,url`。
- **直连探针不带 `proxy` 键**：直接锁死 v0.1.4 的修法，防止有人改回 `proxy: undefined`。
- **`proxy` 键存在时必为字符串**：允许无键，但不允许 `undefined` / `null`。

顺带修正了一条我最初写错的断言：原稿写的是「走代理探针带 proxy 字符串」，但 `controlProbes` 在没有宿主路由函数的自检环境里全部判定为直连，这条断言必然失败。改成「要么无键、要么字符串」后语义才正确——它要防的是 `undefined`，不是要求必须带键。

## 怎么验证

```bash
cd plugins/dsh-vendor-bypass
node --check scripts/verify.mjs
npm test    # 85/85 通过
```

## 怎么装

本包**不发 npm**，安装入口是 GitHub 仓库：

```bash
git clone https://github.com/nevercanner/dsh-vendor-bypass.git
cd dsh-vendor-bypass && git checkout v0.1.5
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
dev_inject_plugin dir=D:/deepseek/plugins/dsh-vendor-bypass
```
