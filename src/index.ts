/**
 * @dsh-external/dsh-vendor-bypass — 让厂商 API 直连，不走 DevSidecar 代理。
 *
 * 病灶：
 *
 *  1. `dsh-llm` 直接请求厂商域名（copilot.tencent.com / www.codebuddy.cn /
 *     www.workbuddy.ai ...），workbuddy 适配器是宿主内的 loopback OpenAI shim，
 *     里面同样是裸 `fetch` 打厂商域名。
 *  2. 两者都走宿主进程的 undici 全局 dispatcher，dispatcher 按
 *     `HTTP_PROXY`/`HTTPS_PROXY` + `NO_PROXY` 决定是否代理。
 *  3. 本机 `HTTP_PROXY=http://127.0.0.1:31181`（DevSidecar）。DevSidecar 的
 *     DNS speed-test 每 60s 轮换预置 IP + 长连接，会间歇 `read ECONNRESET`。
 *  4. 于是同一次代理故障同时产生两种症状：
 *       - `Connection error.`（dsh-llm 直连路径）
 *       - `502 workbuddy upstream server (http 0): transport error:
 *          TypeError: fetch failed`（shim 路径，status 0 → KIND_STATUS.server）
 *
 * 为什么"明明修过还复发"：
 *
 *  上次的修复把厂商清单写进了 `HKCU\Environment` 的 `NO_PROXY`。但 Windows 上
 *  `HKCU\Environment` **只在 explorer.exe 启动那一刻被读入**，之后所有新进程都
 *  从 explorer 继承环境块。explorer 从没重启 → 清单从未到达任何进程 →
 *  宿主进程的 `NO_PROXY` 一直只有默认 5 条 → 厂商域名全部走代理。
 *
 * 修法：把绕过清单**直接注入宿主进程的环境与 dispatcher**，不再依赖
 *  注册表 → explorer → 进程 这条送达链路，也不依赖任何启动脚本。
 *  插件随宿主启动即生效（launch-independent）。
 *
 * 两条防线：
 *  1. 改 `process.env.NO_PROXY` / `no_proxy` —— 让 Node 内建 fetch 的
 *     `EnvHttpProxyAgent`（`NODE_USE_ENV_PROXY=1` 时启用）也读对清单。
 *  2. 重新调用宿主的 `installProxyFromEnvironment` —— 换掉 undici 全局
 *     dispatcher，把厂商域名从代理路由里摘掉。
 *
 * 注意 `applyPolicyEnv` 会把解析后的 policy **写回 process.env**，
 * 这正是"运行中 NO_PROXY 变成默认 5 条"的元凶。所以必须先修 env 再重装
 * dispatcher；重装之后 env 会被写成合并后的清单，正是我们要的。
 */
import type { PluginContext, ProfileContext } from './ctx-types.js'
import z from '@deepseek-ai/schemastery'
import {
  DEFAULT_VENDOR_BYPASS,
  bypassesProxy,
  mergeBypassList,
  splitEntries,
  writeBypassEnv,
} from './bypass.js'
import {
  loadHostHttpProxy,
  loadHostLaunchEnvironment,
  type HostHttpProxy,
  type LaunchEnvironmentSnapshot,
} from './host.js'
import { registerDiagnostics } from './diagnostics.js'

export const name = '@dsh-external/dsh-vendor-bypass'

/**
 * 声明要注入的服务。
 *
 * cordis 里访问 `ctx.tools`（注册诊断工具）**必须**先在 `inject` 里声明，
 * 否则插件 apply 一碰到 `ctx.tools` 就抛
 * `cannot get property "tools" without inject` → fiber 直接进 FAILED 态，
 * 插件一行都不会生效（第一版装上后"没反应"就是这个原因）。
 */
export const inject = ['tools']

export interface Config {
  /** 是否启用。 */
  enabled: boolean
  /** 额外追加的绕过条目（域名或 *.域名）。 */
  extraBypass: string[]
  /** 覆盖默认厂商清单；给了就用它替换默认清单。 */
  vendorBypass?: string[]
  /** 清单文件路径（每行或逗号分隔）；读不到就退回内置默认清单。 */
  listFile?: string
}

export const Config = z.object({
  enabled: z.boolean().default(true).description('是否启用厂商 API 直连（绕过本地代理）'),
  extraBypass: z
    .array(z.string())
    .default([])
    .description('额外追加的绕过条目，例如 api.example.com'),
  vendorBypass: z
    .array(z.string())
    .required(false)
    .description('覆盖内置的默认厂商清单（留空则用内置清单）'),
  listFile: z
    .string()
    .required(false)
    .description('厂商清单文件路径；每行或逗号分隔一条'),
})

/** 插件自用的状态（供工具与自检查询）。 */
export interface VendorBypassState {
  applied: boolean
  list: string
  entries: number
  hostProxyFound: boolean
  error?: string
}

const state: VendorBypassState = {
  applied: false,
  list: '',
  entries: 0,
  hostProxyFound: false,
}

/** 读清单文件；读不到返回 undefined。 */
async function readListFile(path: string): Promise<string[] | undefined> {
  try {
    const { readFile } = await import('node:fs/promises')
    const text = await readFile(path, 'utf8')
    const entries = text
      .split(/[\r\n,]+/)
      .map((entry) => entry.trim())
      .filter((entry) => entry !== '' && !entry.startsWith('#'))
    return entries.length > 0 ? entries : undefined
  } catch {
    return undefined
  }
}

/**
 * 算出本进程最终要用的绕过清单。
 *
 * 顺序：既有 `NO_PROXY` 条目 → 清单文件 → 内置默认清单 → 额外条目。
 * 既有条目排前面，用户自己写的配置不被插件重排。
 *
 * @param env - 环境对象（普通对象或快照都行，只读 `no_proxy`/`NO_PROXY`）。
 * @param config - 插件配置。
 * @returns 合并后的清单。
 */
export async function resolveBypassList(
  env: { no_proxy?: string; NO_PROXY?: string },
  config: Partial<Config> = {},
): Promise<string> {
  const existing = env.no_proxy ?? env.NO_PROXY
  const fileEntries =
    config.listFile === undefined ? undefined : await readListFile(config.listFile)
  const base =
    config.vendorBypass !== undefined
      ? config.vendorBypass
      : fileEntries !== undefined
        ? fileEntries
        : [...DEFAULT_VENDOR_BYPASS]
  return mergeBypassList(existing, [...base, ...(config.extraBypass ?? [])])
}

/**
 * 构造一份带合并清单的环境快照。
 *
 * `installProxyFromEnvironment` 收的不是普通对象，而是 launch environment
 * snapshot（`{ get(name) → { value, source } }`）。宿主启动时用
 * `loadLayeredEnv` 造的快照里，"process" 层是**启动那一刻**的
 * `process.env` 副本 —— 之后改 `process.env` 不会反映进去。
 * 所以这里重建一份快照，"process" 层用修好的 `process.env`。
 *
 * @param env - 已修好的 `process.env`。
 * @param create - 宿主的 `createLaunchEnvironmentSnapshot`。
 * @returns 新快照。
 */
export function buildSnapshot(
  env: NodeJS.ProcessEnv,
  create: (layers: { source: string; values: Record<string, string> }[]) => LaunchEnvironmentSnapshot,
): LaunchEnvironmentSnapshot {
  const values: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined) values[name] = value
  }
  return create([{ source: 'process', values }])
}

/**
 * 核心动作：把厂商清单写进环境，并重装宿主的 undici dispatcher。
 *
 * 抽出来是为了能脱离宿主做回归测试（注入假的 install / create）。
 *
 * @param env - 环境对象。
 * @param config - 插件配置。
 * @param install - 宿主 `dsh-http-proxy` 的 `installProxyFromEnvironment`。
 * @param create - 宿主 `dsh-launch-environment` 的 `createLaunchEnvironmentSnapshot`。
 * @returns 实际生效的清单。
 */
export async function applyVendorBypass(
  env: NodeJS.ProcessEnv,
  config: Partial<Config>,
  install?: (
    env: LaunchEnvironmentSnapshot,
    report?: (message: string) => void,
  ) => Promise<unknown>,
  create?: (layers: { source: string; values: Record<string, string> }[]) => LaunchEnvironmentSnapshot,
): Promise<string> {
  const list = await resolveBypassList(env, config)
  // 先修 env：Node 内建 fetch 的 EnvHttpProxyAgent 与所有 spawn 出来的子进程
  // 都读 env。
  writeBypassEnv(env, list)
  // 再重装 dispatcher：宿主 fetch 走的是全局 dispatcher，它按 policy 路由。
  if (install !== undefined) {
    const snapshot = create === undefined ? undefined : buildSnapshot(env, create)
    await install(snapshot ?? (env as unknown as LaunchEnvironmentSnapshot), (message) => {
      process.stderr.write(`[dsh-vendor-bypass] ${message}\n`)
    })
  }
  state.applied = true
  state.list = list
  state.entries = splitEntries(list).length
  return list
}

export function currentState(): VendorBypassState {
  return { ...state }
}

/**
 * 归一化宿主传进来的配置。
 *
 * 宿主把 patch / config 里的 `config: {}` 原样交给插件，**不会**先过一遍
 * schemastery 的默认值填充。所以 `config.enabled` 是 `undefined`，直接判断
 * `!config.enabled` 会把插件误判成"已禁用"而什么都不做（这正是本插件第一版
 * 装上后不生效的原因）。
 *
 * 这里用 schema 兜底：缺失的字段补默认值，用户显式传的值保留。
 *
 * @param config - 宿主传入的配置。
 * @returns 补齐默认值后的配置。
 */
export function normalizeConfig(config?: Partial<Config>): Config {
  const raw = (config ?? {}) as Partial<Config>
  const enabled = raw.enabled === undefined ? true : raw.enabled
  const extraBypass = Array.isArray(raw.extraBypass) ? raw.extraBypass : []
  const vendorBypass = Array.isArray(raw.vendorBypass) && raw.vendorBypass.length > 0
    ? raw.vendorBypass
    : undefined
  const listFile = typeof raw.listFile === 'string' && raw.listFile !== ''
    ? raw.listFile
    : undefined
  return { enabled, extraBypass, vendorBypass, listFile } as Config
}

export const apply = async (
  ctx: PluginContext & { tools: { register(def: unknown): () => void } },
  config?: Partial<Config>,
) => {
  const resolved = normalizeConfig(config)
  if (!resolved.enabled) {
    ctx.logger.info('[dsh-vendor-bypass] 已禁用，不做任何改动')
    return
  }

  registerDiagnostics(ctx, () => currentState())

  const profileContext = ctx.get('profileContext') as ProfileContext | undefined
  const installAnchor = profileContext?.installAnchor
  const [hostProxy, hostLaunchEnv] = await Promise.all([
    loadHostHttpProxy(installAnchor),
    loadHostLaunchEnvironment(installAnchor),
  ])
  state.hostProxyFound = hostProxy !== undefined

  if (hostProxy === undefined) {
    // 拿不到宿主模块 —— 至少把 env 修好，Node 内建 fetch 与子进程立刻受益。
    const list = await applyVendorBypass(process.env, resolved)
    ctx.logger.warn(
      '[dsh-vendor-bypass] 未能定位宿主的 dsh-http-proxy，只修了环境变量；' +
        `宿主 fetch 的 dispatcher 未更换。清单 ${list.split(',').length} 条：${list}`,
    )
    return
  }

  const list = await applyVendorBypass(
    process.env,
    resolved,
    hostProxy.installProxyFromEnvironment,
    hostLaunchEnv?.createLaunchEnvironmentSnapshot,
  )
  ctx.logger.info(
    `[dsh-vendor-bypass] 厂商 API 直连已生效：${list.split(',').length} 条绕过规则` +
      '（宿主 dsh-http-proxy 已重装 dispatcher）',
  )
}

export type { PluginContext, ProfileContext, PluginLogger, PluginToolsService } from './ctx-types.js'
export {
  DEFAULT_VENDOR_BYPASS,
  bypassesProxy,
  mergeBypassList,
  splitEntries,
  writeBypassEnv,
}
export {
  HOST_MODULES_CANDIDATES,
  hostPathExists,
  hostRequire,
  loadHostHttpProxy,
  loadHostLaunchEnvironment,
  locateHostModulesRoot,
  modulesRootFromPath,
  resolveHostModulesRoot,
} from './host.js'
