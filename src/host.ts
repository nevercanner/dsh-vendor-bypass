/**
 * 定位宿主进程自己的模块实例。
 *
 * 为什么需要这个文件：
 *
 * Node 的模块解析是从"文件所在目录"向上找 `node_modules` 的。插件住在
 * profile 树（`~/.dsh/profiles/desktop/node_modules/...`）或我的插件目录
 * （`D:/deepseek/plugins/...`），两边都**没有** `@deepseek-ai/dsh-http-proxy`。
 * 于是插件自己 `import('undici')` 拿到的是 profile 树的 undici 7.30.1，
 * 而宿主用的是 `resources/app/dsh/node_modules/undici` 8.11.2 ——
 * **两个不同的模块实例**。
 *
 * 在插件里 `setGlobalDispatcher(...)` 只会改到 7.30.1 那份，
 * 宿主的 fetch 照旧走旧 dispatcher → 修复"看起来装了，实际无效"。
 *
 * 唯一可靠的办法：**用宿主的 installAnchor 换算出宿主模块根**，再从那里
 * `createRequire`，让 `dsh-http-proxy` 在**它自己的位置** `await import("undici")`
 * —— 拿到的就是宿主那份 8.11.2。
 */
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { existsSync } from 'node:fs'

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
 * 从宿主 installAnchor 换算出宿主的模块根。
 *
 * installAnchor 的形状是
 * `<runtimeDir>/node_modules/@deepseek-ai/dsh/package.json`，
 * 所以往上三层就是 runtimeDir。
 *
 * @param installAnchor - `ctx.get('profileContext').installAnchor`。
 * @returns 宿主模块根（`.../node_modules`），换算不出来时返回 undefined。
 */
export function resolveHostModulesRoot(installAnchor: string | undefined): string | undefined {
  if (installAnchor === undefined || installAnchor === '') return undefined
  let dir = resolve(dirname(installAnchor))
  // <modulesRoot>/@deepseek-ai/dsh/package.json → 去掉三层。
  for (let i = 0; i < 3; i += 1) dir = dirname(dir)
  const candidate = join(dir, 'node_modules')
  return existsSync(candidate) ? candidate : undefined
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
    const root = resolveHostModulesRoot(arg)
    if (root !== undefined) return root
  }

  // Electron 打包场景：<app>/resources/app/dsh/node_modules
  const execDir = dirname(process.execPath)
  for (const relative of [
    join('resources', 'app', 'dsh'),
    join('resources', 'app'),
    'app',
  ]) {
    const candidate = join(execDir, relative, 'node_modules')
    if (existsSync(candidate)) return candidate
  }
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
  const base = existsSync(anchor) ? anchor : join(root, 'noop.js')
  return createRequire(base)
}

/**
 * 载入宿主自己的 `dsh-http-proxy`。
 *
 * 关键点：必须**从宿主模块根** createRequire，解析出来的必须是宿主那份文件，
 * 它内部 `await import("undici")` 才会拿到宿主的 undici 8.11.2。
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
    const module = (await import(`file://${resolved.replace(/\\/g, '/')}`)) as {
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
    const module = (await import(`file://${resolved.replace(/\\/g, '/')}`)) as {
      createLaunchEnvironmentSnapshot?: HostLaunchEnvironment['createLaunchEnvironmentSnapshot']
    }
    const create = module.createLaunchEnvironmentSnapshot
    if (typeof create !== 'function') return undefined
    return { createLaunchEnvironmentSnapshot: create }
  } catch {
    return undefined
  }
}
