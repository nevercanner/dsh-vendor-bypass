/**
 * 自检：dsh-vendor-bypass。
 *
 * 不依赖宿主 —— 直接调纯逻辑函数 + 注入假的 installProxyFromEnvironment。
 *
 * 回归的是本机真实发生过的两个症状：
 *   1. `Connection error.`（dsh-llm 直连路径）
 *   2. `502 workbuddy upstream server (http 0): transport error:
 *      TypeError: fetch failed`（workbuddy shim 路径）
 * 两者共同的根因是厂商域名被 DevSidecar 代理劫持，所以断言的核心是：
 *   **合并后的 NO_PROXY 必须让每个厂商域名直连，同时不放行 GitHub 等
 *   需要代理的域名。**
 *
 * 跑法：node scripts/verify.mjs
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_VENDOR_BYPASS,
  applyVendorBypass,
  buildSnapshot,
  bypassesProxy,
  currentState,
  mergeBypassList,
  resolveBypassList,
  hostPathExists,
  modulesRootFromPath,
  resolveHostModulesRoot,
  splitEntries,
  writeBypassEnv as writeBypassEnvLocal,
} from '../lib/index.js'
import {
  CONTROL_PROBES,
  VENDOR_PROBES,
  collectDiagnostics,
} from '../lib/diagnostics.js'

let failed = 0
const results = []

function check(name, ok, detail) {
  results.push({ name, ok, detail })
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

function section(title) {
  console.log(`\n--- ${title} ---`)
}

/** 宿主真实会用到的厂商域名（来自 dsh-no-proxy.txt 与 workbuddy 适配器常量）。 */
const VENDOR_HOSTS = [
  'copilot.tencent.com',
  'www.codebuddy.cn',
  'www.workbuddy.ai',
  'api.deepseek.com',
  'chat.deepseek.com',
  'api.minimaxi.com',
  'api.minimax.io',
  'api.minimax.chat',
  'spark-api-open.xf-yun.com',
  'maas-api.cn-huabei-1.xf-yun.com',
  'apihub.agnes-ai.cn',
  'token.sensenova.cn',
  'open.bigmodel.cn',
  'api.moonshot.cn',
  'api.kimi.com',
  'api.xiaomimimo.com',
  'token-plan.cn-beijing.maas.aliyuncs.com',
  'api.z.ai',
  'api.ant-ling.com',
  'codebuddy.cn',
  'workbuddy.ai',
]

/** 必须继续走代理的域名（DevSidecar 是为 GitHub 这类问题装的）。 */
const MUST_STAY_PROXIED = [
  'github.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'objects-origin.githubusercontent.com',
  'registry.npmjs.org',
  'api.openai.com',
]

section('清单解析与去重')
{
  const merged = mergeBypassList('localhost,127.0.0.1,::1,*.local,[::1]', DEFAULT_VENDOR_BYPASS)
  const entries = splitEntries(merged)
  check(
    '既有条目全部保留',
    ['localhost', '127.0.0.1', '::1', '*.local', '[::1]'].every((e) => entries.includes(e)),
    entries.slice(0, 8).join(','),
  )
  check(
    '厂商条目全部追加',
    VENDOR_HOSTS.every((host) => entries.includes(host)),
    `缺失: ${VENDOR_HOSTS.filter((h) => !entries.includes(h)).join(',') || '无'}`,
  )
  check('无重复条目', new Set(entries).size === entries.length, `${entries.length} 条`)
  check(
    '既有条目排在前面（用户配置不被重排）',
    entries.slice(0, 5).join(',') === 'localhost,127.0.0.1,::1,*.local,[::1]',
    entries.slice(0, 5).join(','),
  )

  const deduped = mergeBypassList('example.com,*.example.com,.example.com', ['example.com'])
  check(
    '通配写法与裸域名视为同一条',
    splitEntries(deduped).filter((e) => e.toLowerCase().replace(/^\*?\./, '') === 'example.com')
      .length === 1,
    deduped,
  )

  check('空输入不产生空条目', splitEntries('').length === 0)
  check('空白/逗号混排都能切开', splitEntries('a, b  c,,d').join('|') === 'a|b|c|d')
}

section('厂商域名命中判定（这就是本机 bug 的核心）')
{
  const merged = mergeBypassList(undefined, DEFAULT_VENDOR_BYPASS)
  const notBypassed = VENDOR_HOSTS.filter(
    (host) => !bypassesProxy(merged, `https://${host}/v2/chat/completions`),
  )
  check(
    '所有厂商域名都绕过代理',
    notBypassed.length === 0,
    `未绕过: ${notBypassed.join(',') || '无'}`,
  )

  const wronglyProxied = MUST_STAY_PROXIED.filter(
    (host) => bypassesProxy(merged, `https://${host}/`),
  )
  check(
    'GitHub / npm / OpenAI 继续走代理',
    wronglyProxied.length === 0,
    `被误绕过: ${wronglyProxied.join(',') || '无'}`,
  )

  check('子域匹配裸域名', bypassesProxy('copilot.tencent.com', 'https://a.copilot.tencent.com/'))
  check('裸域名不匹配兄弟域', !bypassesProxy('copilot.tencent.com', 'https://evilcopilot.tencent.com/'))
  check('*. 前缀等价', bypassesProxy('*.tencent.com', 'https://copilot.tencent.com/'))
  check('* 全绕过', bypassesProxy('*', 'https://anything.example/'))
  check('带端口条目只在同端口命中', bypassesProxy('example.com:8443', 'https://example.com:8443/'))
  check(
    '带端口条目不命中别的端口',
    !bypassesProxy('example.com:8443', 'https://example.com/'),
  )
  check('非法 URL 不误判', !bypassesProxy('example.com', 'not a url'))
}

section('环境变量写入')
{
  const env = { NO_PROXY: 'localhost', no_proxy: 'localhost' }
  const merged = mergeBypassList(env.no_proxy, DEFAULT_VENDOR_BYPASS)
  const restore = (await import('../lib/index.js')).writeBypassEnv(env, merged)
  check('NO_PROXY 已更新', env.NO_PROXY === merged)
  check('no_proxy 已更新（undici 读小写优先）', env.no_proxy === merged)
  check(
    '合并结果含厂商域名',
    env.NO_PROXY.includes('copilot.tencent.com') && env.NO_PROXY.includes('www.workbuddy.ai'),
    env.NO_PROXY.slice(0, 80) + '…',
  )
  restore()
  check('restore 恢复原值', env.NO_PROXY === 'localhost' && env.no_proxy === 'localhost')
}

section('applyVendorBypass 端到端（注入假 install）')
{
  const env = {
    HTTP_PROXY: 'http://127.0.0.1:31181',
    HTTPS_PROXY: 'http://127.0.0.1:31181',
    NO_PROXY: 'localhost,127.0.0.1,::1,*.local,[::1]',
    no_proxy: 'localhost,127.0.0.1,::1,*.local,[::1]',
    NODE_USE_ENV_PROXY: '1',
  }
  let installCalled = 0
  let installedEnv = null
  const install = async (e) => {
    installCalled += 1
    installedEnv = e
    return () => {}
  }

  const list = await applyVendorBypass(env, {}, install)
  check('installProxyFromEnvironment 被调用一次', installCalled === 1, `${installCalled} 次`)
  check('安装时 env 已含厂商清单', (installedEnv?.NO_PROXY ?? '').includes('copilot.tencent.com'))
  check('两个代理变量未被改动', env.HTTP_PROXY === 'http://127.0.0.1:31181')
  check(
    '厂商域名在最终 env 下命中绕过',
    bypassesProxy(list, 'https://copilot.tencent.com/v2/chat/completions'),
  )
  check(
    'workbuddy 计费域名同样绕过',
    bypassesProxy(list, 'https://www.codebuddy.cn/v3/config'),
  )
  check(
    'github 仍走代理',
    !bypassesProxy(list, 'https://api.github.com/repos/x/y'),
  )
  check('状态可读', currentState().applied === true, JSON.stringify(currentState()))
}

section('环境快照契约（installProxyFromEnvironment 收的不是普通对象）')
{
  // 真实契约：dsh-http-proxy 的 readEnv 调 env.get(name)?.value.trim()。
  // 传普通对象会抛 TypeError: env.get is not a function。
  const fakeCreate = (layers) => {
    const bySource = new Map(layers.map((l) => [l.source, l.values]))
    return {
      get(name) {
        for (const source of ['process', 'project-env', 'user-env']) {
          const values = bySource.get(source)
          if (!values) continue
          const key =
            process.platform === 'win32' ? name.toUpperCase() : name
          const value = values[key] ?? values[name]
          if (value !== undefined) return { value, source }
        }
        return undefined
      },
    }
  }

  const env = {
    HTTP_PROXY: 'http://127.0.0.1:31181',
    HTTPS_PROXY: 'http://127.0.0.1:31181',
    NO_PROXY: 'localhost,127.0.0.1,::1,*.local,[::1]',
    no_proxy: 'localhost,127.0.0.1,::1,*.local,[::1]',
  }
  let seen = null
  await applyVendorBypass(env, {}, async (snapshot) => {
    seen = snapshot
    return () => {}
  }, fakeCreate)

  check('传给 install 的是快照对象（有 get 方法）', typeof seen?.get === 'function')
  check(
    '快照里 NO_PROXY 已是合并后的清单',
    (seen?.get('no_proxy')?.value ?? '').includes('copilot.tencent.com'),
    seen?.get('no_proxy')?.value?.slice(0, 70) + '…',
  )
  check(
    '快照里 HTTP_PROXY 保留（GitHub 仍走代理）',
    seen?.get('http_proxy')?.value === 'http://127.0.0.1:31181',
    String(seen?.get('http_proxy')?.value),
  )
  check(
    '快照里 no_proxy 小写名优先且有值',
    seen?.get('no_proxy')?.value !== undefined,
  )

  // 直接把快照喂给宿主真实的 resolveProxyPolicy 路径 —— 这里用宿主
  // dsh-http-proxy 的 installProxyFromEnvironment 做一次真实的策略解析。
  // 宿主是 Electron 打包应用：模块根在 app.asar 归档里。
  const anchor = 'D:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json'
  const { loadHostHttpProxy } = await import('../lib/index.js')
  const hostProxy = await loadHostHttpProxy(anchor)
  if (hostProxy === undefined) {
    console.log('SKIP  宿主 dsh-http-proxy 不可达，跳过真实策略解析断言')
  } else {
    const realEnv = {
      HTTP_PROXY: 'http://127.0.0.1:31181',
      HTTPS_PROXY: 'http://127.0.0.1:31181',
      NO_PROXY: 'localhost,127.0.0.1,::1,*.local,[::1]',
      no_proxy: 'localhost,127.0.0.1,::1,*.local,[::1]',
    }
    const merged = await resolveBypassList(realEnv)
    writeBypassEnvLocal(realEnv, merged)
    const snapshot = buildSnapshot(realEnv, fakeCreate)
    let installError = null
    try {
      await hostProxy.installProxyFromEnvironment(snapshot, () => {})
    } catch (error) {
      installError = error
    }
    check(
      '宿主的 installProxyFromEnvironment 接受我们造的快照',
      installError === null,
      installError === null ? 'ok' : String(installError),
    )
  }
}

section('既有清单优先级与额外条目')
{
  const env = { NO_PROXY: 'mycorp.internal' }
  const list = await resolveBypassList(env, { extraBypass: ['api.partner.example'] })
  check('用户既有条目保留', list.includes('mycorp.internal'))
  check('额外条目追加', list.includes('api.partner.example'))
  check('默认清单仍在', list.includes('copilot.tencent.com'))
  check(
    '既有条目排最前',
    list.split(',')[0] === 'mycorp.internal',
    list.split(',').slice(0, 3).join(','),
  )

  const overridden = await resolveBypassList(env, { vendorBypass: ['only.this.example'] })
  check(
    'vendorBypass 覆盖默认清单',
    overridden.includes('only.this.example') && !overridden.includes('copilot.tencent.com'),
    overridden,
  )
}

section('宿主模块定位（installAnchor → 宿主模块根）')
{
  const root = resolveHostModulesRoot(
    'D:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json',
  )
  check(
    'installAnchor 换算出宿主模块根',
    root === 'D:/deepseek/resources/app.asar/dsh/node_modules' ||
      root === 'D:\\deepseek\\resources\\app.asar\\dsh\\node_modules',
    String(root),
  )
  // asar 感知：普通 node 进程看不到 app.asar 内部，但宿主运行时能看到。
  // hostPathExists 对落在 .asar 归档里的路径应返回 true。
  check(
    'hostPathExists 识别 app.asar 归档内的路径（宿主运行时可见）',
    hostPathExists('D:/deepseek/resources/app.asar/dsh/node_modules'),
    String(hostPathExists('D:/deepseek/resources/app.asar/dsh/node_modules')),
  )
  check(
    'hostPathExists 对不存在的普通路径返回 false',
    hostPathExists('D:/deepseek/resources/definitely-not-here/node_modules') === false,
  )
  check('无 installAnchor 时返回 undefined', resolveHostModulesRoot(undefined) === undefined)
  check('空串返回 undefined', resolveHostModulesRoot('') === undefined)

  // 兜底定位：argv 里的路径形状不固定，不能用「固定往上三层」。
  const HOST_ROOT = join('D:', 'deepseek', 'resources', 'app.asar', 'dsh', 'node_modules')
  check(
    '宿主 argv[1]（dsh-desktop-host/lib/index.js）认得出正确的模块根',
    modulesRootFromPath(
      join(HOST_ROOT, '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js'),
    ) === HOST_ROOT,
    String(modulesRootFromPath(
      join(HOST_ROOT, '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js'),
    )),
  )
  check(
    'profile 目录（无 node_modules 段）认不出模块根',
    modulesRootFromPath(join('C:', 'Users', 'HUAWEI', '.dsh', 'profiles', 'desktop')) === undefined,
    String(modulesRootFromPath(join('C:', 'Users', 'HUAWEI', '.dsh', 'profiles', 'desktop'))),
  )
  check(
    'installAnchor 与 argv[1] 认出同一个模块根',
    modulesRootFromPath(
      join(HOST_ROOT, '@deepseek-ai', 'dsh', 'package.json'),
    ) === HOST_ROOT,
  )
  check(
    '旧算法会把 argv[1] 认成多一层 node_modules（回归对照）',
    join(dirname(join(HOST_ROOT, '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js')), '../../../node_modules')
      !== HOST_ROOT,
  )
}

section('与本机事实来源一致性')
{
  const listFile = 'D:/deepseek/dsh-no-proxy.txt'
  if (existsSync(listFile)) {
    const onDisk = splitEntries(readFileSync(listFile, 'utf8'))
    const missing = onDisk.filter((entry) => !DEFAULT_VENDOR_BYPASS.includes(entry))
    check(
      '内置默认清单覆盖 dsh-no-proxy.txt 全部条目',
      missing.length === 0,
      `缺失: ${missing.join(',') || '无'}`,
    )
    const extra = DEFAULT_VENDOR_BYPASS.filter((entry) => !onDisk.includes(entry))
    check(
      '内置默认清单无多余条目',
      extra.length === 0,
      `多余: ${extra.join(',') || '无'}`,
    )
  } else {
    console.log(`SKIP  清单文件不存在，跳过一致性断言: ${listFile}`)
  }
}

section('运行期诊断探针')
{
  // 假的宿主路由函数：只有命中清单的 URL 才直连（等价于 undici 的语义）。
  const fakeRouteFor = (url) => {
    const bypassed = bypassesProxy(mergeBypassList('localhost,127.0.0.1'), [
      ...DEFAULT_VENDOR_BYPASS,
    ]) && bypassesProxy(DEFAULT_VENDOR_BYPASS.join(','), url)
    return bypassed ? { proxied: false } : { proxied: true, proxy: 'http://127.0.0.1:31181' }
  }

  const noProxy = DEFAULT_VENDOR_BYPASS.join(',')
  const d = await collectDiagnostics(
    { get: () => undefined },
    noProxy,
    true,
    DEFAULT_VENDOR_BYPASS.length,
    true,
  )

  check('诊断：applied 为真', d.applied === true)
  check('诊断：厂商探针非空', d.vendorProbes.length === VENDOR_PROBES.length)
  check('诊断：对照探针非空', d.controlProbes.length === CONTROL_PROBES.length)
  check(
    '诊断：每个厂商探针都被清单命中',
    d.vendorProbes.every((p) => p.bypassed === true),
    d.vendorProbes.filter((p) => !p.bypassed).map((p) => p.url).join(','),
  )
  check(
    '诊断：每个对照探针都没被清单命中',
    d.controlProbes.every((p) => p.bypassed === false),
    d.controlProbes.filter((p) => p.bypassed).map((p) => p.url).join(','),
  )
  check(
    '诊断：对照探针确实被判定为走代理',
    d.controlProbes.every((p) => p.proxied === true),
    d.controlProbes.filter((p) => !p.proxied).map((p) => p.url).join(','),
  )
  check(
    '诊断：厂商探针在有路由函数时判定为直连',
    d.vendorProbes.every((p) => p.proxied === false),
    d.vendorProbes.filter((p) => p.proxied).map((p) => p.url).join(','),
  )
  check('诊断：note 报告成功', d.note.includes('厂商 API 全部直连'), d.note)

  // 回归：厂商探针如果还在走代理，note 必须报出来（不能静默）。
  const leaked = await collectDiagnostics(
    { get: () => undefined },
    'localhost,127.0.0.1,::1',
    true,
    3,
    true,
  )
  check(
    '诊断：厂商仍在走代理时必须报警',
    leaked.vendorProbes.some((p) => p.proxied === true) &&
      leaked.note.includes('走代理'),
    leaked.note,
  )

  // 回归：插件没执行时必须报出来。
  const notApplied = await collectDiagnostics({ get: () => undefined }, noProxy, false, 0, true)
  check('诊断：未执行时报警', notApplied.note.includes('尚未执行'), notApplied.note)

  // 回归：只修 env 没换 dispatcher 时必须报出来。
  const envOnly = await collectDiagnostics({ get: () => undefined }, noProxy, true, 26, false)
  check('诊断：只修 env 时报警', envOnly.note.includes('dispatcher 未更换'), envOnly.note)

  // 回归：对照站点不再走代理时必须报出来（GitHub 需要代理）。
  const brokenControl = await collectDiagnostics(
    { get: () => undefined },
    '*',
    true,
    1,
    true,
  )
  check(
    '诊断：对照站点被误绕过时报警',
    brokenControl.note.includes('对照站点不再走代理'),
    brokenControl.note,
  )

  check('诊断：fakeRouteFor 可用', fakeRouteFor(new URL('https://api.github.com/')).proxied === true)

  // 回归：诊断结果必须能无损穿过 JSON 序列化。
  // 宿主（dsh-tools）把工具返回值做一次 JSON round-trip 再比对，键值里出现
  // `proxy: undefined` 时序列化会丢掉整个键 → 桥报 "value is not lossless JSON"，
  // 工具调用直接失败（v0.1.3 的真实故障）。这里对每条产出路径都做同一次校验。
  const lossless = (value) =>
    JSON.stringify(JSON.parse(JSON.stringify(value))) === JSON.stringify(value)
  const cases = [
    ['成功路径', d],
    ['厂商泄漏', leaked],
    ['未执行', notApplied],
    ['只修 env', envOnly],
    ['对照被绕过', brokenControl],
  ]
  for (const [label, value] of cases) {
    check(`诊断：${label}的输出可无损 JSON 序列化`, lossless(value))
    check(
      `诊断：${label}的探针键形状统一`,
      [...value.vendorProbes, ...value.controlProbes].every((p) => {
        const keys = Object.keys(p).sort().join(',')
        return keys === 'bypassed,proxied,url' || keys === 'bypassed,proxied,proxy,url'
      }),
    )
  }
  check(
    '诊断：直连探针不带 proxy 键（避免 undefined）',
    d.vendorProbes.every((p) => p.proxied === false && !('proxy' in p)),
  )
  // 有 proxy 键时必须是字符串（不能是 undefined/null，否则又被序列化吃掉）；
  // 没有该键则不校验取值。`controlProbes` 在无宿主路由函数时全部直连，所以这里
  // 检查"要么无键、要么字符串"，而不是断言它们一定带 proxy。
  check(
    '诊断：proxy 键存在时必为字符串',
    [...d.vendorProbes, ...d.controlProbes].every(
      (p) => !('proxy' in p) || typeof p.proxy === 'string',
    ),
  )
}

section('宿主工具形状契约（fiber failed 的两个真因）')
// 真因 1：cordis 里访问 ctx.tools 必须先声明 inject，否则 fiber 直接 FAILED：
//   Error: cannot get property "tools" without inject
const idxSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.ts'), 'utf8')
check(
  '源码声明 inject 包含 tools（否则 cordis 抛 cannot get property "tools" without inject）',
  /export const inject\s*=\s*\[[^\]]*['"]tools['"]/.test(idxSrc),
  idxSrc.split('\n').find((l) => l.includes('export const inject')) ?? '(未找到 inject 声明)',
)

// 真因 2：宿主要求 output = { schema, render }，render 必须在 output 里面；execute 在 output 外面。
//   render 放错层级 → TypeError: tool "..." must declare output { schema, render, presentationMeta? }
const diagSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diagnostics.ts'), 'utf8')
const outStart = diagSrc.indexOf('output: {')
const renderAt = diagSrc.indexOf('render(')
const outEnd = diagSrc.indexOf('\n    },', outStart)
const renderIsInsideOutput = outStart >= 0 && renderAt > outStart && renderAt < outEnd
check(
  'render 写在 output 块内部（宿主校验 output.render 必须是函数）',
  renderIsInsideOutput,
  renderIsInsideOutput ? 'render 位于 output: { ... } 之内' : 'render 不在 output 块内 → 宿主会抛 must declare output',
)
section('bundle 装配契约（冷启动会不会被整条跳过）')
// 冷启动时 profile 装配器读每个 bundle 包自己的 package.json 的 dsh.bundle.patch，
// 才知道用哪个 patch 文件把它挂进 loader。缺 dsh.bundle 字段的包会被整条跳过：
//   dsh: skipping profile bundle "@dsh-external/dsh-vendor-bypass":
//   Error: dsh: profile bundle "..." declares no dsh.bundle in its package.json
// 于是「profile 里注册了、patch 里也写了，但冷启动根本不加载」。
const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'))
check('package.json 声明 dsh.bundle.patch', typeof pkg?.dsh?.bundle?.patch === 'string', pkg?.dsh?.bundle?.patch ?? '(缺失)')
const patchFile = join(dirname(fileURLToPath(import.meta.url)), '..', pkg?.dsh?.bundle?.patch ?? 'cordis.patch.yml')
check('bundle patch 文件存在', existsSync(patchFile), patchFile)
const patchText = existsSync(patchFile) ? readFileSync(patchFile, 'utf8') : ''
check('bundle patch 插入本插件行', patchText.includes('dsh-vendor-bypass') && patchText.includes('@dsh-external/dsh-vendor-bypass'), '')
check('package.json files 收录 bundle patch 文件', Array.isArray(pkg?.files) && pkg.files.includes('cordis.patch.yml'), JSON.stringify(pkg?.files))
section('发布产物可安装性（装得上、跑得起来吗）')
// 踩过的坑：把 @deepseek-ai/schemastery 放在 peerDependencies 里时，
// 用 `npm install <本地目录>`（DSH profile 用的正是 link: 软链）装出来的副本，
// ESM 会从软链指向的真实路径解析依赖，而那个目录没有 node_modules，
// 于是 lib/index.js import schemastery 直接 ERR_MODULE_NOT_FOUND。
// schemastery 是运行时真依赖（src/index.ts import z from ...），必须放 dependencies。
const pkgJson = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'))
check('schemastery 在 dependencies（运行时真依赖，不能只当 peer）', pkgJson?.dependencies?.['@deepseek-ai/schemastery'] !== undefined, JSON.stringify(pkgJson?.dependencies))
check('dsh-tools 仍是 peerDependency（宿主提供工具注册 API）', pkgJson?.peerDependencies?.['@deepseek-ai/dsh-tools'] !== undefined, JSON.stringify(pkgJson?.peerDependencies))
check('peerDependencies 里不再有 schemastery（避免装出半残副本）', pkgJson?.peerDependencies?.['@deepseek-ai/schemastery'] === undefined, '')
const srcText = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.ts'), 'utf8')
check('源码确实 import 了 schemastery（证明它不是可选项）', srcText.includes("from '@deepseek-ai/schemastery'"), '')
check('files 收录 cordis.patch.yml（bundle 装配契约的另一半）', pkgJson?.files?.includes('cordis.patch.yml') === true, JSON.stringify(pkgJson?.files))
section('自包含 bundle 契约（link: 安装能不能活）')
// DSH profile 用 `link:` 软链装插件。npm install <本地目录> 建的是软链，
// ESM 从软链指向的真实路径解析依赖 —— 那个目录没有 node_modules。
// 所以 schemastery 必须在 main 指向的入口里内联（dist/），否则 import 直接炸。
const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkgSelf = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))
check('main 指向自包含 bundle（dist/index.js）', pkgSelf?.main === './dist/index.js', String(pkgSelf?.main))
check('files 收录 dist（bundle 必须进包）', pkgSelf?.files?.includes('dist') === true, JSON.stringify(pkgSelf?.files))
const distPath = join(pkgRoot, 'dist', 'index.js')
const distExists = existsSync(distPath)
check('dist/index.js 存在', distExists, distPath)
if (distExists) {
  const distSrc = readFileSync(distPath, 'utf8')
  check('bundle 里没有裸 import schemastery（已内联）', !/from\s+['\"]@deepseek-ai\/schemastery['\"]/.test(distSrc), '')
  check('bundle 里没有裸 import cordis（peer 由宿主提供，运行时不需要）', !/from\s+['\"]cordis['\"]/.test(distSrc), '')
  check('bundle 里没有裸 import dsh-tools（peer 由宿主提供）', !/from\s+['\"]@deepseek-ai\/dsh-tools['\"]/.test(distSrc), '')
  check('bundle 只 import node: 内置模块', !/from\s+['\"](?!node:)[^'\"]+['\"]/.test(distSrc.replace(/from\s+['\"]node:[^'\"]+['\"]/g, '')), '')
}
console.log(`\n${results.length - failed}/${results.length} 通过`)
if (failed > 0) {
  console.error(`${failed} 项断言失败`)
  process.exit(1)
}
process.exit(0)
