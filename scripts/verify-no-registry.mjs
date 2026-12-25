/**
 * 回归测试：确保本插件**永远不写注册表**。
 *
 * 背景（v0.1.5 之前的做法留下的坑）：
 *
 *   曾经的修复把厂商绕过清单写进 `HKCU\Environment` 的 `NO_PROXY`，指望新进程
 *   从 explorer 继承到这份清单。但 Windows 上 `HKCU\Environment` **只在
 *   explorer.exe 启动那一刻**被读入环境块，之后所有新进程都从 explorer 继承 ——
 *   explorer 从没重启，那份修复**从未到达任何进程**，厂商域名照样被本地代理劫持。
 *
 * 现在本插件的做法是：把清单直接注入**宿主进程自己**的 `process.env.NO_PROXY` /
 * `no_proxy`，再重装宿主的 undici dispatcher。送达路径只有「插件 → 宿主进程内存」，
 * 没有任何一条经过注册表。
 *
 * 所以这里用三层回归把它钉死：
 *
 *   1. **静态层**：源码 / 编译产物里不允许出现任何注册表写入形态
 *      （reg.exe、reg add、setx、HKEY_*、HKCU\Environment、child_process 等）。
 *      注释里提到这些词是允许的（病灶说明需要），所以扫描前先做词法级的注释剥离，
 *      并且保留字符串字面量（注册表写入必然以字符串形态出现，不能被误删）。
 *   2. **行为层**：跑一遍插件的真实 `apply` 流程，**前后**快照注册表
 *      `HKCU\Environment\NO_PROXY`，要求完全一致（不存在就前后都不存在，
 *      存在就前后值一字不改）。
 *   3. **端到端层**：在一个「注册表里没有 NO_PROXY」的冷启动子进程里跑 `apply`，
 *      要求该子进程的 `NO_PROXY` 已经有厂商清单（直连能力成立），
 *      而注册表依旧没有任何变化 —— 即「直连能力与注册表完全无关」。
 *
 * 跑法：node scripts/verify-no-registry.mjs
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

let failed = 0
const results = []

function check(name, ok, detail) {
  results.push({ name, ok })
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

function skip(name, reason) {
  console.log(`SKIP  ${name}  — ${reason}`)
}

/**
 * 词法级剥掉注释，但**保留字符串字面量**。
 *
 * 为什么不能简单按行去 `//` 后面：诊断探针里有 `https://copilot.tencent.com/...`
 * 这样的 URL，`//` 出现在字符串中间。为什么不能正则删块注释：代码里也可能出现
 * `/*` 字面量。所以手写一个小状态机：代码 / 单引号串 / 双引号串 / 模板串 /
 * 行注释 / 块注释，注释状态一律丢弃，字符串状态原样保留。
 *
 * @param code - 源码文本。
 * @returns 去掉注释后的代码文本。
 */
export function stripComments(code) {
  let out = ''
  let i = 0
  const n = code.length
  while (i < n) {
    const ch = code[i]
    const next = code[i + 1]
    if (ch === '/' && next === '/') {
      while (i < n && code[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      out += ch
      i += 1
      while (i < n) {
        if (code[i] === '\\') {
          out += code[i] + (code[i + 1] ?? '')
          i += 2
          continue
        }
        out += code[i]
        if (code[i] === quote) {
          i += 1
          break
        }
        i += 1
      }
      continue
    }
    out += ch
    i += 1
  }
  return out
}

/** 不允许出现在代码（去注释后）里的注册表写入形态。 */
const FORBIDDEN = [
  { name: 'reg.exe 调用', re: /\breg\.exe\b/i },
  { name: 'reg add / delete / import', re: /\breg(?:\.exe)?\s+(?:add|delete|import)\b/i },
  { name: 'setx 写环境变量', re: /\bsetx\b/i },
  { name: 'HKEY_CURRENT_USER / HKEY_LOCAL_MACHINE', re: /\bHKEY_(?:CURRENT|LOCAL)_USER\b/i },
  { name: 'HKCU 注册表路径', re: /\bHK(?:CU|LM)\b/i },
  { name: 'Environment\\NO_PROXY 写入目标', re: /Environment\\+NO_PROXY/i },
  { name: '子进程调用（child_process）', re: /\bchild_process\b/ },
  { name: 'PowerShell 注册表 cmdlet', re: /\b(?:Set-ItemProperty|New-ItemProperty|Set-Item|reg)\b/ },
]

/** 收集要扫的源码与产物文件。 */
function collectTargets() {
  const targets = []
  const srcDir = join(ROOT, 'src')
  if (existsSync(srcDir)) {
    for (const name of readdirSync(srcDir)) {
      if (name.endsWith('.ts')) targets.push(join('src', name))
    }
  }
  const libDir = join(ROOT, 'lib')
  if (existsSync(libDir)) {
    for (const name of readdirSync(libDir)) {
      if (name.endsWith('.js')) targets.push(join('lib', name))
    }
  }
  const distFile = join(ROOT, 'dist', 'index.js')
  if (existsSync(distFile)) targets.push(join('dist', 'index.js'))
  return targets
}

console.log('--- 静态层：源码与产物里没有注册表写入 ---')
{
  const targets = collectTargets()
  check('扫到了待检文件', targets.length > 0, `${targets.length} 个：${targets.join(', ')}`)
  for (const rel of targets) {
    const code = stripComments(readFileSync(join(ROOT, rel), 'utf8'))
    const hits = FORBIDDEN.filter((rule) => rule.re.test(code))
    check(
      `${rel} 不含注册表写入形态`,
      hits.length === 0,
      hits.length === 0 ? '' : hits.map((h) => h.name).join('、'),
    )
  }
  // 反向对照：注释剥离器本身要有效，但字符串不能被误删。
  const probeComment = stripComments('// 写进 HKCU\\Environment 的 NO_PROXY\nconst a = 1\n')
  check('注释剥离器有效（注释里的 HKCU 被剔除）', !probeComment.includes('HKCU'), probeComment.trim())
  const probeString = stripComments('const a = "reg add X"\n')
  check('注释剥离器保留字符串（字符串里的 reg add 仍在）', probeString.includes('reg add'), probeString.trim())
  // 诊断探针里的真实 URL（`//` 出现在字符串中间），剥离器不能误判为注释。
  const probeUrl = stripComments('const u = "https://api.github.com/repos"\n')
  check('注释剥离器不把 URL 里的 // 当注释', probeUrl.includes('https://'), probeUrl.trim())
}

console.log('\n--- 安装与发布入口：脚本里没有改注册表的命令 ---')
{
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const scriptText = Object.values(pkg.scripts ?? {}).join(' ')
  check(
    'package.json 的 scripts 不含 reg / setx 调用',
    !/\breg(?:\.exe)?\s+(?:add|delete|import)\b/i.test(scriptText) && !/\bsetx\b/i.test(scriptText),
    scriptText,
  )
  check(
    'npm test 链包含不写注册表的回归脚本',
    String(pkg.scripts?.test ?? '').includes('verify:no-registry'),
    String(pkg.scripts?.test ?? ''),
  )
  const patchFile = join(ROOT, pkg?.dsh?.bundle?.patch ?? 'cordis.patch.yml')
  if (existsSync(patchFile)) {
    const patch = readFileSync(patchFile, 'utf8')
    check(
      'bundle patch 里没有注册表相关配置',
      !/reg\.exe|setx|HKEY_|HK(?:CU|LM)/i.test(patch),
      patch.replace(/\s+/g, ' ').slice(0, 120),
    )
  }
}

/** 读注册表里 NO_PROXY 的快照（不存在时 exists=false）。 */
function registrySnapshot() {
  const result = spawnSync('reg.exe', ['query', 'HKCU\\Environment', '/v', 'NO_PROXY'], {
    encoding: 'utf8',
    windowsHide: true,
  })
  return {
    exists: result.status === 0,
    stdout: (result.stdout ?? '').trim(),
  }
}

/** 在子进程里跑插件的 apply，回收结果。 */
function runApplyInChild() {
  const script = [
    'const mod = await import(process.argv[1])',
    'const ctx = {',
    '  get: () => undefined,',
    '  logger: { info() {}, warn() {}, error() {} },',
    '  tools: { register: () => () => {} },',
    '}',
    'await mod.apply(ctx, {})',
    'const list = process.env.NO_PROXY ?? process.env.no_proxy ?? ""',
    'const vendor = ["copilot.tencent.com", "api.deepseek.com", "api.moonshot.cn", "www.workbuddy.ai"]',
    'process.stdout.write(JSON.stringify({',
    '  entries: list.split(",").filter((x) => x !== "").length,',
    '  hasVendor: vendor.every((v) => list.includes(v)),',
    '  hasDefault: list.includes("localhost") && list.includes("127.0.0.1"),',
    '}))',
  ].join('\n')
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script, pathToFileURL(join(ROOT, 'lib', 'index.js')).href], {
    encoding: 'utf8',
    cwd: ROOT,
    windowsHide: true,
  })
  let payload = {}
  try {
    payload = JSON.parse(run.stdout ?? '{}')
  } catch {
    payload = {}
  }
  return { run, payload }
}

console.log('\n--- 行为层：跑插件的 apply，注册表前后完全一致 ---')
if (process.platform !== 'win32') {
  skip('注册表快照比对', '非 Windows，无注册表')
} else {
  const before = registrySnapshot()
  const { run, payload } = runApplyInChild()
  const after = registrySnapshot()
  check(
    'apply 子进程跑成功',
    run.status === 0,
    run.status === 0 ? '' : (run.stderr ?? '').trim().slice(0, 300),
  )
  check(
    'apply 后子进程 NO_PROXY 已含全部厂商清单（直连能力成立）',
    payload.hasVendor === true,
    `条目 ${payload.entries ?? 0} 条`,
  )
  check('默认 loopback 条目被保留', payload.hasDefault === true)
  check(
    '注册表 NO_PROXY 的存在性未变',
    before.exists === after.exists,
    `before.exists=${before.exists} after.exists=${after.exists}`,
  )
  check(
    '注册表 NO_PROXY 的值逐字未变',
    before.stdout === after.stdout,
    before.exists ? '值保持不变' : '注册表里依然没有这个值',
  )
  check(
    '注册表快照前后完全一致（一旦写注册表必失败）',
    JSON.stringify(before) === JSON.stringify(after),
    '',
  )
}

console.log('\n--- 端到端层：注册表为空时，冷启动子进程仍直连 ---')
if (process.platform !== 'win32') {
  skip('冷启动端到端', '非 Windows')
} else {
  const before = registrySnapshot()
  const { run, payload } = runApplyInChild()
  const after = registrySnapshot()
  check('冷启动子进程执行成功', run.status === 0, run.status === 0 ? '' : (run.stderr ?? '').trim().slice(0, 300))
  check(
    '注册表里没有 NO_PROXY 时，子进程仍能拿到完整厂商清单',
    payload.hasVendor === true && payload.entries > 0,
    `条目 ${payload.entries ?? 0} 条`,
  )
  check(
    '冷启动全过程注册表零变化',
    JSON.stringify(before) === JSON.stringify(after),
    before.exists ? '（注册表里本来就有值，也必须一字未改）' : '（注册表里没有值，仍没有）',
  )
}

console.log(`\n${results.length - failed}/${results.length} 通过`)
if (failed > 0) {
  console.error(`${failed} 项断言失败`)
  process.exit(1)
}
process.exit(0)
