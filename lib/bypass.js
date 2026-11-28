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
export const NO_PROXY_NAMES = ['no_proxy', 'NO_PROXY'];
/**
 * 默认厂商绕过清单。
 *
 * 与 `D:\deepseek\dsh-no-proxy.txt` 保持一致（那份清单是本机的事实来源），
 * 这里内嵌一份作为兜底：清单文件不在时插件依然能修好路由。
 *
 * 注意 `*.local` 之类的通配写法保留原样 —— 匹配逻辑与 undici 的
 * `NO_PROXY` 语义一致：条目去掉 `*.`/`.` 前缀后匹配 host 本身或其子域。
 */
export const DEFAULT_VENDOR_BYPASS = [
    'localhost',
    '127.0.0.1',
    '::1',
    '[::1]',
    '*.local',
    'api.minimaxi.com',
    'api.minimax.io',
    'api.minimax.chat',
    'spark-api-open.xf-yun.com',
    'maas-api.cn-huabei-1.xf-yun.com',
    'copilot.tencent.com',
    'codebuddy.cn',
    'www.codebuddy.cn',
    'apihub.agnes-ai.cn',
    'token.sensenova.cn',
    'api.deepseek.com',
    'chat.deepseek.com',
    'open.bigmodel.cn',
    'api.moonshot.cn',
    'api.kimi.com',
    'api.xiaomimimo.com',
    'token-plan.cn-beijing.maas.aliyuncs.com',
    'api.z.ai',
    'api.ant-ling.com',
    'www.workbuddy.ai',
    'workbuddy.ai',
];
/** 把一条清单按逗号/空白切开，去掉空项。 */
export function splitEntries(value) {
    if (value === undefined || value === null)
        return [];
    return value
        .split(/[,\s]+/)
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '');
}
/**
 * 归一化一条绕过条目，用于比较与去重。
 *
 * 去重键 = 去掉 `*.`/`.` 前缀、小写、去掉结尾的点。
 * 于是 `copilot.tencent.com`、`*.copilot.tencent.com`、`.copilot.tencent.com`
 * 是同一个条目 —— 但**保留列表里第一次出现的写法**，因为用户可能写了端口
 * （`example.com:8443`）而通配写法会丢掉端口语义。
 */
export function normalizeEntry(entry) {
    return entry
        .toLowerCase()
        .replace(/^\*?\./, '')
        .replace(/\.$/, '');
}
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
export function mergeBypassList(existing, additions = DEFAULT_VENDOR_BYPASS) {
    const merged = [];
    const seen = new Set();
    for (const entry of [...splitEntries(existing), ...additions]) {
        const key = normalizeEntry(entry);
        if (key === '' || seen.has(key))
            continue;
        seen.add(key);
        merged.push(entry);
    }
    return merged.join(',');
}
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
export function entryMatchesHost(entry, host) {
    const normalizedHost = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    const trimmed = entry.trim().toLowerCase();
    if (trimmed === '')
        return false;
    if (trimmed === '*')
        return true;
    const candidate = trimmed.replace(/^\*?\./, '').replace(/\.$/, '');
    if (candidate === '')
        return false;
    return normalizedHost === candidate || normalizedHost.endsWith(`.${candidate}`);
}
/**
 * 合并后的清单是否让某个 URL 直连。
 *
 * @param noProxy - 合并后的清单。
 * @param url - 目标 URL 字符串或 URL 对象。
 * @returns true 表示应当绕过代理直连。
 */
export function bypassesProxy(noProxy, url) {
    let parsed;
    try {
        parsed = url instanceof URL ? url : new URL(url);
    }
    catch {
        return false;
    }
    const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    const port = parsed.port !== '' ? parsed.port : parsed.protocol === 'https:' ? '443' : '80';
    for (const raw of splitEntries(noProxy)) {
        const entry = raw.toLowerCase();
        if (entry === '')
            continue;
        if (entry === '*')
            return true;
        // 带端口的条目只在端口相同时命中。
        const colon = entry.lastIndexOf(':');
        if (colon !== -1 && !entry.endsWith(']')) {
            const entryHost = entry.slice(0, colon);
            const entryPort = entry.slice(colon + 1);
            if (entryPort !== port)
                continue;
            if (entryMatchesHost(entryHost, host))
                return true;
            continue;
        }
        if (entryMatchesHost(entry, host))
            return true;
    }
    return false;
}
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
export function writeBypassEnv(env, list) {
    const previous = new Map();
    for (const name of NO_PROXY_NAMES) {
        previous.set(name, env[name]);
        env[name] = list;
    }
    return () => {
        for (const [name, value] of previous) {
            if (value === undefined)
                Reflect.deleteProperty(env, name);
            else
                env[name] = value;
        }
    };
}
//# sourceMappingURL=bypass.js.map