/**
 * 厂商 API 直连的绕过清单逻辑（纯函数，无副作用，可单测）。
 *
 * 病灶背景：`NO_PROXY` 决定了 Node 的 undici 代理 agent 是否把请求送进
 * DevSidecar 这类本地代理。本机 DevSidecar 代理会间歇性 `read ECONNRESET`
 * （长连接 + DNS speed-test 轮换 IP），厂商 API 一旦被它劫持，症状就是
 * dsh 的 "Connection error." 和 workbuddy shim 的
 * `502 workbuddy upstream server (http 0): transport error: TypeError: fetch failed`。
 *
 * 这里只负责"清单怎么合并、怎么判定命中"，不碰 undici、不碰 process.env，
 * 便于在没有宿主的情况下做回归测试。
 */
/** 一次匹配使用的两个名字：undici 读小写优先，本包两者都写。 */
export declare const NO_PROXY_NAMES: readonly ["no_proxy", "NO_PROXY"];
/**
 * 默认厂商绕过清单。
 *
 * 与 `D:\deepseek\dsh-no-proxy.txt` 保持一致（那份清单是本机的事实来源），
 * 这里内嵌一份作为兜底：清单文件不在时插件依然能修好路由。
 *
 * 注意 `*.local` 之类的通配写法保留原样 —— 匹配逻辑与 undici 的
 * `NO_PROXY` 语义一致：条目去掉 `*.`/`.` 前缀后匹配 host 本身或其子域。
 */
export declare const DEFAULT_VENDOR_BYPASS: readonly string[];
/** 把一条清单按逗号/空白切开，去掉空项。 */
export declare function splitEntries(value: string | undefined | null): string[];
/**
 * 归一化一条绕过条目，用于比较与去重。
 *
 * 去重键 = 去掉 `*.`/`.` 前缀、小写、去掉结尾的点。
 * 于是 `copilot.tencent.com`、`*.copilot.tencent.com`、`.copilot.tencent.com`
 * 是同一个条目 —— 但**保留列表里第一次出现的写法**，因为用户可能写了端口
 * （`example.com:8443`）而通配写法会丢掉端口语义。
 */
export declare function normalizeEntry(entry: string): string;
/**
 * 合并绕过清单：保留既有条目在前，追加清单里没有的，去重。
 *
 * 顺序有意义 —— 用户自己写的条目排在前面，插件追加的在后面，
 * 这样 `--no-proxy` 之类的既有配置不会被插件重排。
 *
 * @param existing - 进程环境里已经有的 `NO_PROXY` 值。
 * @param additions - 插件要追加的条目。
 * @returns 合并后的清单，用逗号连接。
 */
export declare function mergeBypassList(existing: string | undefined | null, additions?: readonly string[]): string;
/**
 * 一条清单条目是否匹配某个 host。
 *
 * 语义与 `dsh-http-proxy` 的 `bypassesProxy` 一致：
 * 条目名一个 host，同时匹配它自己与它的所有子域；前缀 `*.`/`.` 可省略；
 * `*` 匹配一切。
 *
 * @param entry - 一条已经 trim 过的清单条目。
 * @param host - 目标 host（小写）。
 * @returns 是否命中。
 */
export declare function entryMatchesHost(entry: string, host: string): boolean;
/**
 * 合并后的清单是否让某个 URL 直连。
 *
 * @param noProxy - 合并后的清单。
 * @param url - 目标 URL 字符串或 URL 对象。
 * @returns true 表示应当绕过代理直连。
 */
export declare function bypassesProxy(noProxy: string, url: string | URL): boolean;
/**
 * 把合并后的清单写进环境变量。
 *
 * 两个名字都写（`no_proxy` 与 `NO_PROXY`）：undici 与 Node 内建 fetch
 * 读小写优先，但别的消费者（curl、Python、git）读大写。只写一个会让
 * 另一半消费者继续走代理。
 *
 * @param env - 目标环境对象。
 * @param list - 合并后的清单。
 * @returns 恢复函数，把两个名字恢复成原值。
 */
export declare function writeBypassEnv(env: NodeJS.ProcessEnv, list: string): () => void;
