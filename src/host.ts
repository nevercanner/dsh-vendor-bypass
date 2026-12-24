/**
 * 定位宿主进程自己的模块实例。
 *
 * 为什么需要这个文件：
 *
 * Node 的模块解析是从"文件所在目录"向上找 `node_modules` 的。插件住在
 * profile 树（`~/.dsh/profiles/desktop/node_modules/...`）或我的插件目录
 * （`D:/deepseek/plugins/...`），两边都**没有** `@deepseek-ai/dsh-http-proxy`。
 * 于是插件自己 `import('undici')` 拿到的是 profile 树的 undici 7.30.1，
 * 而宿主用的是 `resources/app.asar/dsh/node_modules/undici` 8.12.4 ——
 * **两个不同的模块实例**。
 *
 * 在插件里 `setGlobalDispatcher(...)` 只会改到 7.30.1 那份，
 * 宿主的 fetch 照旧走旧 dispatcher → 修复"看起来装了，实际无效"。
 *
 * 唯一可靠的办法：**用宿主的 installAnchor 换算出宿主模块根**，再从那里
 * `createRequire`，让 `dsh-http-proxy` 在**它自己的位置** `await import("undici")`
 * —— 拿到的就是宿主那份 8.12.4。
 */
import { createRequire } from 'node:module'
import { dirname, join, resolve, sep } from 'node:path'

import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/**
 * 宿主 `dsh-http-proxy` 的接口。
 *
 * 注意 `env` **不是**普通对象 —— 它是 launch environment snapshot，
 * 形状是 `{ get(name): { value, source, path? } | undefined }`。
 * 传普通对象会抛 `TypeError: env.get is not a function`。
 */
export interface HostHttpProxy {
  installProxyFromEnvironment(
    env: LaunchEnvironmentSnapshot,
    report?: (message: string) => void,
  ): Promise<() => Promise<void>>
}

/** launch environment snapshot 的形状（`@deepseek-ai/dsh-launch-environment`）。 */
export interface LaunchEnvironmentSnapshot {
  get(name: string): { value: string; source: string; path?: string } | undefined
  getFrom?(name: string, sources: string[]): { value: string; source: string; path?: string } | undefined
}

/** 宿主 `dsh-launch-environment` 的接口。 */
export interface HostLaunchEnvironment {
  createLaunchEnvironmentSnapshot(layers: {
    source: string
    path?: string
    values: Record<string, string>
  }[]): LaunchEnvironmentSnapshot
}

/**
 * 判断一个路径在**宿主运行时**是否存在。
 *
 * 为什么需要 asar 感知：宿主是 Electron 打包应用，运行时目录是
 * `resources/app.asar/dsh/node_modules` —— Electron 把 asar 当虚拟目录树，
 * 普通 fs 调用能直接穿透。但**宿主之外的普通 node 进程**看不到 asar 内部
 * （`existsSync(".../app.asar/dsh/node_modules")` 为 false）。
 *
 * 所以这里不能只看 `existsSync`：路径落在某个 `.asar` 归档里时，
 * 归档文件本身存在即意味着这条路径在宿主运行时存在。
 *
 * @param p - 目标路径。
 * @returns 宿主运行时可见即返回 true。
 */
export function hostPathExists(p: string): boolean {
  if (existsSync(p)) return true
  let current = resolve(p)
  for (;;) {
    const parent = dirname(current)
    if (parent === current) return false
    if (parent.endsWith('.asar')) return existsSync(parent)
    current = parent
  }
}

/**
 * 宿主模块根的候选相对路径（Electron 打包布局优先）。
 *
 * - `resources/app.asar/dsh/node_modules`：当前宿主布局（app.asar 归档）。
 * - `resources/app/dsh/node_modules`：未打包成 asar 的开发布局。
 * - `resources/app/node_modules`：宿主把依赖平铺在 app 根的布局。
 */
export const HOST_MODULES_CANDIDATES: readonly string[] = [
  join('resources', 'app.asar', 'dsh', 'node_modules'),
  join('resources', 'app', 'dsh', 'node_modules'),
  join('resources', 'app', 'node_modules'),
]

/**
 * 从一条路径里认出「宿主模块根」。
 *
 * 认法：路径里**最后一个** `node_modules` 目录就是模块根本身。
 * 宿主的两条真实路径都符合：
 *
 * - installAnchor：`<runtimeDir>/node_modules/@deepseek-ai/dsh/package.json`
 * - 宿主进程 argv[1]：`<runtimeDir>/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js`
 *
 * 为什么要按「最后一个 node_modules 段」认，而不是「固定往上三层」：
 * 固定三层对 installAnchor 成立，对 argv 里的**任意**路径就不成立 ——
 * 例如 argv[1] 是 `.../node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js`，
 * 往上三层正好停在 `node_modules`，再拼一个 `node_modules` 就得到
 * `.../node_modules/node_modules`（不存在）；对 profile 目录
 * `C:/Users/<user>/.dsh/profiles/desktop` 则会得到 `C:/Users/<user>/node_modules`
 * —— **一个真实存在但完全无关的目录**，一旦命中就会把宿主模块定位到错误的地方。
 *
 * @param p - 任意路径。
 * @returns 认出的模块根；路径里没有 node_modules 段时返回 undefined。
 */
export function modulesRootFromPath(p: string): string | undefined {
  const normalized = resolve(p)
  const segments = normalized.split(/[\\/]/)
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    if (segments[i]?.toLowerCase() === 'node_modules') {
      return segments.slice(0, i + 1).join(sep)
    }
  }
  return undefined
}

/**
 * 从宿主 installAnchor 换算出宿主的模块根。
 *
 * installAnchor 的形状是
 * `<runtimeDir>/node_modules/@deepseek-ai/dsh/package.json`，
 * 其中 `node_modules` 段即宿主模块根。
 *
 * @param installAnchor - `ctx.get('profileContext').installAnchor`。
 * @returns 宿主模块根（`.../node_modules`），换算不出来时返回 undefined。
 */
export function resolveHostModulesRoot(installAnchor: string | undefined): string | undefined {
  if (installAnchor === undefined || installAnchor === '') return undefined
  const candidate = modulesRootFromPath(installAnchor)
  if (candidate === undefined) return undefined
  return hostPathExists(candidate) ? candidate : undefined
}

/**
 * 从几个候选位置里找出宿主自己的模块根。
 *
 * 候选顺序：
 *  1. installAnchor 换算出的宿主模块根（官方锚点，最准）
 *  2. 宿主进程 argv 里出现的 `node_modules/@deepseek-ai/dsh/package.json`（兜底）
 *  3. 宿主进程自己的 `execPath` 旁边（Electron 打包场景）
 *
 * @param installAnchor - installAnchor，缺失时其余候选仍然生效。
 * @returns 宿主模块根。
 */
export function locateHostModulesRoot(installAnchor: string | undefined): string | undefined {
  const fromAnchor = resolveHostModulesRoot(installAnchor)
  if (fromAnchor !== undefined) return fromAnchor

  for (const arg of process.argv) {
    const candidate = modulesRootFromPath(arg)
    if (candidate === undefined) continue
    if (hostPathExists(candidate)) return candidate
  }

  // Electron 打包场景：<app>/resources/app.asar/dsh/node_modules
  const execDir = dirname(process.execPath)
  for (const relative of HOST_MODULES_CANDIDATES) {
    const candidate = join(execDir, relative)
    if (hostPathExists(candidate)) return candidate
  }
  // 开发态：<app>/app/node_modules
  const devCandidate = join(execDir, 'app', 'node_modules')
  if (hostPathExists(devCandidate)) return devCandidate
  return undefined
}

/**
 * 以宿主模块根为基准建立 require。
 *
 * @param installAnchor - installAnchor。
 * @returns createRequire 实例；找不到宿主模块根时返回 undefined。
 */
export function hostRequire(installAnchor: string | undefined): NodeRequire | undefined {
  const root = locateHostModulesRoot(installAnchor)
  if (root === undefined) return undefined
  const anchor = join(root, '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  const base = hostPathExists(anchor) ? anchor : join(root, 'noop.js')
  return createRequire(base)
}

/**
 * 载入宿主自己的 `dsh-http-proxy`。
 *
 * 关键点：必须**从宿主模块根** createRequire，解析出来的必须是宿主那份文件，
 * 它内部 `await import("undici")` 才会拿到宿主的 undici 8.12.4。
 *
 * @param installAnchor - installAnchor。
 * @returns 宿主模块；找不到时返回 undefined。
 */
export async function loadHostHttpProxy(
  installAnchor: string | undefined,
): Promise<HostHttpProxy | undefined> {
  const require = hostRequire(installAnchor)
  if (require === undefined) return undefined
  try {
    const resolved = require.resolve('@deepseek-ai/dsh-http-proxy')
    const module = (await import(pathToFileURL(resolved).href)) as {
      installProxyFromEnvironment?: HostHttpProxy['installProxyFromEnvironment']
    }
    const install = module.installProxyFromEnvironment
    if (typeof install !== 'function') return undefined
    return { installProxyFromEnvironment: install }
  } catch {
    return undefined
  }
}

/**
 * 载入宿主自己的 `dsh-launch-environment`（用来重建环境快照）。
 *
 * @param installAnchor - installAnchor。
 * @returns 宿主模块；找不到时返回 undefined。
 */
export async function loadHostLaunchEnvironment(
  installAnchor: string | undefined,
): Promise<HostLaunchEnvironment | undefined> {
  const require = hostRequire(installAnchor)
  if (require === undefined) return undefined
  try {
    const resolved = require.resolve('@deepseek-ai/dsh-launch-environment')
    const module = (await import(pathToFileURL(resolved).href)) as {
      createLaunchEnvironmentSnapshot?: HostLaunchEnvironment['createLaunchEnvironmentSnapshot']
    }
    const create = module.createLaunchEnvironmentSnapshot
    if (typeof create !== 'function') return undefined
    return { createLaunchEnvironmentSnapshot: create }
  } catch {
    return undefined
  }
}
