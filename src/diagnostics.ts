/**
 * 运行期诊断：把"厂商 API 现在到底走不走代理"这件事变成可查询的。
 *
 * 为什么需要：
 *
 * 修复本身是"看不见"的 —— 写进 `process.env` 的 NO_PROXY、换掉的 undici
 * 全局 dispatcher，都不会在 UI 上留下痕迹。而"看起来装了但实际无效"正是
 * 这次故障的根源（插件自己 `import('undici')` 改的是另一份模块实例）。
 * 所以必须有一个**在宿主进程里**跑的工具，直接读宿主当前的 env 与
 * dispatcher 路由决策，用事实回答"厂商请求还走不走 31181"。
 *
 * 判定方式：调用宿主自己的 `dsh-http-proxy.proxyRouteFor(url)`。
 * 它返回 `{ proxied: boolean }`，proxied=true 就意味着这个 URL 会被送进
 * 本地代理。传参必须是 **URL 对象**（内部读 `url.protocol`），传字符串会
 * 永远返回 proxied:false —— 这正是当初集成测试误判的原因。
 */
import type { PluginContext, ProfileContext } from './ctx-types.js'
import { bypassesProxy } from './bypass.js'
import { loadHostHttpProxy, type HostHttpProxy } from './host.js'

/** 工具执行上下文（只用到 agent id，这里保持最小依赖）。 */
type ToolExec = {
  name: string
  agent?: { id: string; ctx: PluginContext }
}

/** `ctx.tools` 的最小形状。 */
type ToolsService = {
  register(def: unknown): () => void
}

/** 宿主 `dsh-http-proxy` 里我们用到的部分。 */
interface HostRouteProbe extends HostHttpProxy {
  proxyRouteFor?(url: URL): { proxied: boolean; proxy?: string }
}

/** 诊断用的默认探针集合：厂商域名 + 对照组（应当走代理的站点）。 */
export const VENDOR_PROBES = [
  'https://copilot.tencent.com/v2/chat/completions',
  'https://www.codebuddy.cn/v2/chat/completions',
  'https://api.deepseek.com/models',
  'https://api.moonshot.cn/v1/chat/completions',
  'https://api.kimi.com/v1/chat/completions',
  'https://open.bigmodel.cn/api/paas/v4/chat/completions',
  'https://www.workbuddy.ai/v2/chat/completions',
] as const

/** 对照组：这些站点确实需要代理（GitHub 网络问题），必须仍然 proxied=true。 */
export const CONTROL_PROBES = [
  'https://api.github.com/repos',
  'https://registry.npmjs.org/',
  'https://api.openai.com/v1/models',
] as const

export interface ProbeResult {
  url: string
  proxied: boolean
  bypassed: boolean
  proxy?: string
}

export interface VendorBypassDiagnostics {
  applied: boolean
  entries: number
  noProxy: string
  httpProxy: string
  httpsProxy: string
  hostProxyFound: boolean
  vendorProbes: ProbeResult[]
  controlProbes: ProbeResult[]
  note: string
}

/**
 * 跑一遍探针，判定每个 URL 当前会被路由到哪。
 *
 * @param routeFor - 宿主的 `proxyRouteFor`；缺失时退化为本地清单判定。
 * @param noProxy - 当前进程生效的 NO_PROXY 清单。
 * @param urls - 要探测的 URL 列表，默认厂商探针集。
 * @returns 探针结果。
 */
export function probeRoutes(
  routeFor: ((url: URL) => { proxied: boolean; proxy?: string }) | undefined,
  noProxy: string,
  urls: readonly string[] = [...VENDOR_PROBES],
): ProbeResult[] {
  return urls.map((url) => {
    const parsed = new URL(url)
    const bypassed = bypassesProxy(noProxy, parsed)
    let proxied: boolean
    let proxy: string | undefined
    if (routeFor !== undefined) {
      const route = routeFor(parsed)
      proxied = route.proxied
      proxy = route.proxy
    } else {
      // 没有宿主路由函数时只能按清单推断：命中清单 → 直连。
      proxied = !bypassed
    }
    // 宿主工具结果桥做 JSON round-trip 一致性校验：`proxy` 若设为
    // undefined，序列化时键会丢失，与带键的对象不相等 → 报
    // "value is not lossless JSON"。所以 `proxy` 只在有值时才挂上键，
    // 与 schema（proxy 不在 required 里）一致。
    const result: ProbeResult = { url, proxied, bypassed }
    if (proxy !== undefined) result.proxy = proxy
    return result
  })
}

/**
 * 采集运行期诊断信息。
 *
 * @param ctx - 插件上下文（用于取 profileContext 的 installAnchor）。
 * @param noProxy - 当前生效的清单。
 * @param applied - 插件是否已经执行过。
 * @param entries - 清单条目数。
 * @param hostProxyFound - 是否定位到宿主 dsh-http-proxy。
 * @returns 诊断结果。
 */
export async function collectDiagnostics(
  ctx: PluginContext,
  noProxy: string,
  applied: boolean,
  entries: number,
  hostProxyFound: boolean,
): Promise<VendorBypassDiagnostics> {
  const profileContext = ctx.get('profileContext') as ProfileContext | undefined
  const hostProxy = await loadHostHttpProxy(profileContext?.installAnchor)
  const routeFor = (hostProxy as HostRouteProbe | undefined)?.proxyRouteFor

  const vendorProbes = probeRoutes(routeFor, noProxy, VENDOR_PROBES)
  const controlProbes = probeRoutes(routeFor, noProxy, CONTROL_PROBES)
  const vendorLeaking = vendorProbes.filter((p) => p.proxied)
  const controlBroken = controlProbes.filter((p) => !p.proxied)

  let note: string
  if (!applied) note = '插件尚未执行：厂商请求仍在走本地代理。'
  else if (!hostProxyFound)
    note = '只修了环境变量：宿主 dispatcher 未更换，宿主 fetch 仍按旧策略路由。'
  else if (vendorLeaking.length > 0)
    note = `仍有 ${vendorLeaking.length} 个厂商 URL 走代理：${vendorLeaking.map((p) => p.url).join(', ')}`
  else if (controlBroken.length > 0)
    note = `厂商已直连，但 ${controlBroken.length} 个对照站点不再走代理：${controlBroken.map((p) => p.url).join(', ')}`
  else note = '厂商 API 全部直连，对照站点仍走代理。'

  return {
    applied,
    entries,
    noProxy,
    httpProxy: process.env.HTTP_PROXY ?? process.env.http_proxy ?? '',
    httpsProxy: process.env.HTTPS_PROXY ?? process.env.https_proxy ?? '',
    hostProxyFound,
    vendorProbes,
    controlProbes,
    note,
  }
}

/**
 * 注册诊断工具。
 *
 * @param ctx - 插件上下文。
 * @param getState - 取当前状态（清单 / 已应用 / 条目数 / 是否找到宿主模块）。
 */
export function registerDiagnostics(
  ctx: PluginContext & { tools: ToolsService },
  getState: () => {
    applied: boolean
    list: string
    entries: number
    hostProxyFound: boolean
  },
): void {
  ctx.tools.register({
    name: 'tool_vendor_bypass_status',
    description:
      '诊断厂商 API 的代理路由：读宿主进程当前生效的 NO_PROXY 与 dsh-http-proxy 的 ' +
      'proxyRouteFor 判定，列出厂商 URL（copilot.tencent.com / api.deepseek.com / ' +
      'api.moonshot.cn ...）与对照 URL（github / npm / api.openai.com）各自是否走本地代理。' +
      '用于确认"厂商直连、GitHub 仍走代理"是否真的生效。',
    parameters: {
      refresh: {
        type: 'boolean',
        description: '为 true 时重新采集（默认就是实时采集）。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: [
          'applied',
          'entries',
          'noProxy',
          'httpProxy',
          'httpsProxy',
          'hostProxyFound',
          'vendorProbes',
          'controlProbes',
          'note',
        ],
        properties: {
          applied: { type: 'boolean' },
          entries: { type: 'number' },
          noProxy: { type: 'string' },
          httpProxy: { type: 'string' },
          httpsProxy: { type: 'string' },
          hostProxyFound: { type: 'boolean' },
          vendorProbes: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['url', 'proxied', 'bypassed'],
              properties: {
                url: { type: 'string' },
                proxied: { type: 'boolean' },
                bypassed: { type: 'boolean' },
                proxy: { type: 'string' },
              },
            },
          },
          controlProbes: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['url', 'proxied', 'bypassed'],
              properties: {
                url: { type: 'string' },
                proxied: { type: 'boolean' },
                bypassed: { type: 'boolean' },
                proxy: { type: 'string' },
              },
            },
          },
          note: { type: 'string' },
        },
      },
      // ⚠️ 宿主（dsh-tools）的工具形状是：
      //   output: { schema, render }   ← render 在 output **里面**
      //   execute(...)                  ← execute 在 output **外面**
      // 参照 plugins/dsh-tool-toggle/src/index.ts:698-853。宿主校验
      // `typeof output.render !== "function"`，render 放错位置会抛
      // `must declare output { schema, render, presentationMeta? }` → fiber failed。
      render(_args: unknown, value: VendorBypassDiagnostics) {
        const line = (p: ProbeResult): string =>
          `  ${p.proxied ? '走代理' : '直连  '} ${p.url}${p.proxy ? `  → ${p.proxy}` : ''}`
        return [
          {
            type: 'text',
            text: [
              `厂商 API 绕过：${value.applied ? '已生效' : '未生效'}（${value.entries} 条规则）`,
              `NO_PROXY=${value.noProxy || '(空)'}`,
              `HTTP_PROXY=${value.httpProxy || '(空)'}  HTTPS_PROXY=${value.httpsProxy || '(空)'}`,
              '',
              '厂商探针（期望全部直连）:',
              ...value.vendorProbes.map(line),
              '',
              '对照探针（期望仍走代理）:',
              ...value.controlProbes.map(line),
              '',
              value.note,
            ].join('\n'),
          },
        ]
      },
    },
    async execute(_args: { refresh?: boolean }, _exec: ToolExec) {
      const state = getState()
      return await collectDiagnostics(
        ctx,
        state.list || process.env.NO_PROXY || process.env.no_proxy || '',
        state.applied,
        state.entries,
        state.hostProxyFound,
      )
    },
  })
}
