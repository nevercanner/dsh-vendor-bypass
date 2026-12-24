/**
 * 本包自用的最小宿主类型。
 *
 * 为什么不用 `@deepseek-ai/cordis` 的类型：宿主是 Electron 打包应用，
 * cordis 的类型定义只存在于宿主运行时的 asar 里，**不在任何 .d.ts 里**
 *（`@deepseek-ai/cordis` 没有 types 入口）。一旦 `import type { Context }
 * from "@deepseek-ai/cordis"`，`tsc` 就报 TS2307，且**无法重建 lib/** ——
 * 这正是 v0.1.5 之前 `npm run build` 跑不通的真因。
 *
 * 所以这里声明本包实际用到的最小结构：只有 `get`、`logger`、`tools`。
 * 结构化类型（duck typing）足够，宿主传进来的对象天然满足。
 */
/** 插件用到的 logger 子集。 */
export interface PluginLogger {
    info(message: string): void;
    warn(message: string): void;
    error?(message: string): void;
}
/** 插件用到的工具注册服务子集。 */
export interface PluginToolsService {
    register(definition: unknown): () => void;
}
/** 插件用到的上下文子集。 */
export interface PluginContext {
    get(key: string): unknown;
    logger: PluginLogger;
    tools?: PluginToolsService;
}
/** 宿主提供的 profileContext 形状（只用到 installAnchor）。 */
export interface ProfileContext {
    installAnchor?: string;
}
