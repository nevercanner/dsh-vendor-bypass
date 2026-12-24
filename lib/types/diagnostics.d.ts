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
import type { PluginContext } from './ctx-types.js';
/** `ctx.tools` 的最小形状。 */
type ToolsService = {
    register(def: unknown): () => void;
};
/** 诊断用的默认探针集合：厂商域名 + 对照组（应当走代理的站点）。 */
export declare const VENDOR_PROBES: readonly ["https://copilot.tencent.com/v2/chat/completions", "https://www.codebuddy.cn/v2/chat/completions", "https://api.deepseek.com/models", "https://api.moonshot.cn/v1/chat/completions", "https://api.kimi.com/v1/chat/completions", "https://open.bigmodel.cn/api/paas/v4/chat/completions", "https://www.workbuddy.ai/v2/chat/completions"];
/** 对照组：这些站点确实需要代理（GitHub 网络问题），必须仍然 proxied=true。 */
export declare const CONTROL_PROBES: readonly ["https://api.github.com/repos", "https://registry.npmjs.org/", "https://api.openai.com/v1/models"];
export interface ProbeResult {
    url: string;
    proxied: boolean;
    bypassed: boolean;
    proxy?: string;
}
export interface VendorBypassDiagnostics {
    applied: boolean;
    entries: number;
    noProxy: string;
    httpProxy: string;
    httpsProxy: string;
    hostProxyFound: boolean;
    vendorProbes: ProbeResult[];
    controlProbes: ProbeResult[];
    note: string;
}
/**
 * 跑一遍探针，判定每个 URL 当前会被路由到哪。
 *
 * @param routeFor - 宿主的 `proxyRouteFor`；缺失时退化为本地清单判定。
 * @param noProxy - 当前进程生效的 NO_PROXY 清单。
 * @param urls - 要探测的 URL 列表，默认厂商探针集。
 * @returns 探针结果。
 */
export declare function probeRoutes(routeFor: ((url: URL) => {
    proxied: boolean;
    proxy?: string;
}) | undefined, noProxy: string, urls?: readonly string[]): ProbeResult[];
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
export declare function collectDiagnostics(ctx: PluginContext, noProxy: string, applied: boolean, entries: number, hostProxyFound: boolean): Promise<VendorBypassDiagnostics>;
/**
 * 注册诊断工具。
 *
 * @param ctx - 插件上下文。
 * @param getState - 取当前状态（清单 / 已应用 / 条目数 / 是否找到宿主模块）。
 */
export declare function registerDiagnostics(ctx: PluginContext & {
    tools: ToolsService;
}, getState: () => {
    applied: boolean;
    list: string;
    entries: number;
    hostProxyFound: boolean;
}): void;
export {};
