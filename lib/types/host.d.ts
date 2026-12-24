/**
 * 宿主 `dsh-http-proxy` 的接口。
 *
 * 注意 `env` **不是**普通对象 —— 它是 launch environment snapshot，
 * 形状是 `{ get(name): { value, source, path? } | undefined }`。
 * 传普通对象会抛 `TypeError: env.get is not a function`。
 */
export interface HostHttpProxy {
    installProxyFromEnvironment(env: LaunchEnvironmentSnapshot, report?: (message: string) => void): Promise<() => Promise<void>>;
}
/** launch environment snapshot 的形状（`@deepseek-ai/dsh-launch-environment`）。 */
export interface LaunchEnvironmentSnapshot {
    get(name: string): {
        value: string;
        source: string;
        path?: string;
    } | undefined;
    getFrom?(name: string, sources: string[]): {
        value: string;
        source: string;
        path?: string;
    } | undefined;
}
/** 宿主 `dsh-launch-environment` 的接口。 */
export interface HostLaunchEnvironment {
    createLaunchEnvironmentSnapshot(layers: {
        source: string;
        path?: string;
        values: Record<string, string>;
    }[]): LaunchEnvironmentSnapshot;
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
export declare function hostPathExists(p: string): boolean;
/**
 * 宿主模块根的候选相对路径（Electron 打包布局优先）。
 *
 * - `resources/app.asar/dsh/node_modules`：当前宿主布局（app.asar 归档）。
 * - `resources/app/dsh/node_modules`：未打包成 asar 的开发布局。
 * - `resources/app/node_modules`：宿主把依赖平铺在 app 根的布局。
 */
export declare const HOST_MODULES_CANDIDATES: readonly string[];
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
export declare function resolveHostModulesRoot(installAnchor: string | undefined): string | undefined;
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
export declare function locateHostModulesRoot(installAnchor: string | undefined): string | undefined;
/**
 * 以宿主模块根为基准建立 require。
 *
 * @param installAnchor - installAnchor。
 * @returns createRequire 实例；找不到宿主模块根时返回 undefined。
 */
export declare function hostRequire(installAnchor: string | undefined): NodeRequire | undefined;
/**
 * 载入宿主自己的 `dsh-http-proxy`。
 *
 * 关键点：必须**从宿主模块根** createRequire，解析出来的必须是宿主那份文件，
 * 它内部 `await import("undici")` 才会拿到宿主的 undici 8.12.4。
 *
 * @param installAnchor - installAnchor。
 * @returns 宿主模块；找不到时返回 undefined。
 */
export declare function loadHostHttpProxy(installAnchor: string | undefined): Promise<HostHttpProxy | undefined>;
/**
 * 载入宿主自己的 `dsh-launch-environment`（用来重建环境快照）。
 *
 * @param installAnchor - installAnchor。
 * @returns 宿主模块；找不到时返回 undefined。
 */
export declare function loadHostLaunchEnvironment(installAnchor: string | undefined): Promise<HostLaunchEnvironment | undefined>;
