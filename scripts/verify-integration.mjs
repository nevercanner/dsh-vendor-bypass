/**
 * 集成验证：用宿主真实的 dsh-http-proxy + undici 8.11.2 验证修复前后的路由。
 * 跑法：node scripts/verify-integration.mjs
 */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const HOST_ROOT = 'D:/deepseek/resources/app/dsh/node_modules'
const req = createRequire(`${HOST_ROOT}/@deepseek-ai/dsh-http-proxy/lib/index.js`)

const load = async (specifier) =>
  import(pathToFileURL(req.resolve(specifier)).href)

const hostProxy = await load('@deepseek-ai/dsh-http-proxy')
const launchEnv = await load('@deepseek-ai/dsh-launch-environment')
const undici = await load('undici')

const { applyVendorBypass } = await import('../lib/index.js')

// 模拟宿主启动时的坏状态：NO_PROXY 只有默认 5 条。
const processEnv = {
  HTTP_PROXY: 'http://127.0.0.1:31181',
  HTTPS_PROXY: 'http://127.0.0.1:31181',
  NO_PROXY: 'localhost,127.0.0.1,::1,*.local,[::1]',
  no_proxy: 'localhost,127.0.0.1,::1,*.local,[::1]',
  NODE_USE_ENV_PROXY: '1',
}

const VENDORS = [
  'https://copilot.tencent.com/v2/chat/completions',
  'https://www.codebuddy.cn/v3/config',
  'https://www.workbuddy.ai/',
  'https://api.deepseek.com/chat/completions',
  'https://api.minimaxi.com/',
  'https://api.kimi.com/',
  'https://api.z.ai/',
]
const MUST_PROXY = [
  'https://api.github.com/',
  'https://raw.githubusercontent.com/',
  'https://registry.npmjs.org/',
  'https://api.openai.com/',
]

let failed = 0
const check = (name, ok, detail) => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

console.log('=== 修复前（宿主启动时的坏状态）===')
// 先按宿主启动时的方式装一次策略：NO_PROXY 只有默认 5 条。
await hostProxy.installProxyFromEnvironment(
  launchEnv.createLaunchEnvironmentSnapshot([{ source: 'process', values: { ...processEnv } }]),
  () => {},
)
for (const url of VENDORS) {
  const route = hostProxy.proxyRouteFor(new URL(url))
  console.log(`  proxied=${route.proxied}  ${url}`)
}
const beforeVendorsProxied = VENDORS.filter((u) => hostProxy.proxyRouteFor(new URL(u)).proxied)
check(
  '修复前厂商域名确实全部被代理（复现本机 bug）',
  beforeVendorsProxied.length === VENDORS.length,
  `${beforeVendorsProxied.length}/${VENDORS.length}`,
)
const beforeGithubProxied = MUST_PROXY.filter((u) => hostProxy.proxyRouteFor(new URL(u)).proxied)
check(
  '修复前 GitHub / npm 确实走代理',
  beforeGithubProxied.length === MUST_PROXY.length,
  `${beforeGithubProxied.length}/${MUST_PROXY.length}`,
)

console.log('\n=== 应用插件 ===')
const list = await applyVendorBypass(
  processEnv,
  {},
  hostProxy.installProxyFromEnvironment,
  launchEnv.createLaunchEnvironmentSnapshot,
)
console.log(`  清单 ${list.split(',').length} 条`)

console.log('\n=== 修复后 ===')
for (const url of [...VENDORS, ...MUST_PROXY]) {
  const route = hostProxy.proxyRouteFor(new URL(url))
  console.log(`  proxied=${route.proxied}  ${url}`)
}

const stillProxied = VENDORS.filter((u) => hostProxy.proxyRouteFor(new URL(u)).proxied)
check(
  '修复后厂商域名全部直连',
  stillProxied.length === 0,
  `仍被代理: ${stillProxied.join(',') || '无'}`,
)

const brokenProxy = MUST_PROXY.filter((u) => !hostProxy.proxyRouteFor(new URL(u)).proxied)
check(
  '修复后 GitHub / npm / OpenAI 仍走代理',
  brokenProxy.length === 0,
  `不再代理: ${brokenProxy.join(',') || '无'}`,
)

check(
  'global dispatcher 已换成策略 agent',
  undici.getGlobalDispatcher().constructor.name === 'Agent',
  undici.getGlobalDispatcher().constructor.name,
)

check(
  'process.env.NO_PROXY 已含厂商清单',
  (processEnv.NO_PROXY ?? '').includes('copilot.tencent.com'),
)

console.log(`\n${failed === 0 ? '全部通过' : `${failed} 项失败`}`)
process.exit(failed === 0 ? 0 : 1)
