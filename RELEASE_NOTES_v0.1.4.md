# v0.1.4 — 修 "not lossless JSON"

## 病灶
宿主工具结果桥做 JSON round-trip 一致性校验：把对象 `JSON.stringify` → 拿回来 → 比较。
`collectDiagnostics` 的探针对象在宿主未提供路由函数时会设 `proxy = undefined`，
而 `JSON.stringify({ proxy: undefined })` 序列化后 `proxy` 键直接消失。
比较 `JSON.parse(JSON.stringify(obj))` 与 `obj` 时：`obj.proxy` 存在（undefined）但解析后缺失 → 不相等 → 报
`"value is not lossless JSON"`。

## 症状
宿主里调 `tool_vendor_bypass_status` 时，工具结果旁边出现一条 "value is not lossless JSON" 警告。
功能本身没坏，但每次调用都告警，影响体验。

## 改了什么
`src/diagnostics.ts` → `dist/index.js` → `lib/diagnostics.js` 三处同步：

```ts
// 改前
return { url, proxied, bypassed, proxy }   // proxy 可能 undefined

// 改后
const result: ProbeResult = { url, proxied, bypassed }
if (proxy !== undefined) result.proxy = proxy
return result
```

`proxy` 键只在有值时才挂上——与 `ProbeResult` schema（`proxy` 不在 required 里）一致，
JSON 序列化前后完全等价。

## 怎么验证
- `npm test` 全绿（73/73）
- 宿主里调 `tool_vendor_bypass_status`：不再出现 "not lossless JSON" 警告

## 安装
`dsh install @dsh-external/dsh-vendor-bypass@0.1.4`
