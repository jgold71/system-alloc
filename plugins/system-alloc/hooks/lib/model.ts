// The collector's data, grouped into apps, and the plain-English "why" sections for memory, CPU and disk.
// The same rules as the System Allocation page (system-alloc.html), written for the pane.
import type { BarSeg, Line, Section } from '../../types'

/** A Claude Code session, from its command line: who started it, its model, session id and project folder name. */
export type CC = { from: 'app' | 'terminal'; model: string | null; session: string | null; project: string | null; ver: string | null }
export type Proc = {
  pid: number; ppid: number; name: string; desc: string | null
  mem: number; ws: number; commit: number; shared: number | null
  cpu: number; io: number; start: number
  /** Chromium/Electron process type (renderer, gpu, network...) or 'claude code'. */
  role?: string
  /** The package or script a runtime (node, python, java...) is running. */
  hint?: string
  cc?: CC
}
export type Stats = {
  host: string; admin: boolean; cores: number; uptime: number; cpu: number
  installed: number; total: number; avail: number; commit: number
  kpaged: number; knonpaged: number
  km?: { pagedRes: number | null; nonpaged: number | null; driverRes: number | null; codeRes: number | null; cacheRes: number | null; modified: number | null; hvRoot: number | null }
  vms?: { name: string; mb: number; deposited: number }[]
  deep?: { scanned: number; skipped: number }
  cpux?: { interrupt: number | null; dpc: number | null }
  disk?: { read: number | null; write: number | null; queue: number | null; pagesIn: number | null; pagesOut: number | null; disks: { name: string; active: number }[] }
  procs: Proc[]
}
/** role is a plain-English label ('window', 'graphics', 'Claude Code', 'tool'...); detail names the session, package or script; sess is the PID of the Claude Code session a process belongs to. */
export type Member = { pid: number; name: string; own: number; sh: number; cpu: number; io: number; start: number; role: string; detail: string; sess: number | null; orphan: boolean; parent: string | null }
export type Group = { key: string; exe: string; desc: string | null; mem: number; own: number; sh: number; cpu: number; io: number; n: number; oldest: number; procs: Member[] }

export const PALETTE = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9']
export const GRAY = '#8a8178'
const HOSTS = new Set(['msedgewebview2.exe', 'conhost.exe'])

export const fmtMB = (mb: number): string => (mb >= 1024 ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB` : `${Math.round(mb)} MB`)
export const fmtCpu = (v: number): string => (v < 0.05 ? '0%' : v < 10 ? `${v.toFixed(1)}%` : `${Math.round(v)}%`)
export const fmtIO = (v: number): string => (v < 0.05 ? '0 MB/s' : v < 10 ? `${v.toFixed(1)} MB/s` : `${Math.round(v)} MB/s`)
const fmtDur = (s: number): string => (s < 60 ? `${s} seconds` : s < 3600 ? `${Math.round(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`)
const fmtDate = (ms: number): string => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export const label = (g: Group): string =>
  g.key === 'memory compression' ? 'Compressed memory' : g.desc !== null && g.desc.length <= 30 ? g.desc : g.exe.replace(/\.exe$/i, '')

/** The collector's process types, in plain English. */
const ROLE_NAMES: Record<string, string> = {
  renderer: 'window', extension: 'extension', gpu: 'graphics', network: 'network', 'node service': 'background service',
  audio: 'audio', 'video capture': 'video capture', storage: 'storage', media: 'media', 'crash reporter': 'crash reporter',
  helper: 'helper', 'claude code': 'Claude Code',
}
const isClaude = (p: Proc): boolean => p.name.toLowerCase() === 'claude.exe' || p.role === 'claude code'

/** "Opus 5.5" from "claude-opus-5-5", "Sonnet (1M)" from "sonnet[1m]". */
export function modelName(m: string | null): string {
  if (m === null || m === '') return ''
  const big = /\[1m\]/i.test(m) ? ' (1M)' : ''
  const id = m.replace(/\[1m\]/i, '').replace(/^claude-/, '')
  const r = /^([a-z]+)-(\d+)(?:-(\d+))?/i.exec(id)
  const cap = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1)
  if (r !== null) return `${cap(r[1]!)} ${r[2]}${r[3] !== undefined && r[3].length <= 2 ? `.${r[3]}` : ''}${big}`
  return cap(id) + big
}
/** "Claude Code · my-project (Opus 5.5)" */
export function sessionName(cc: CC | undefined, pid: number): string {
  if (cc === undefined) return `Claude Code (PID ${pid})`
  const where = cc.project ?? (cc.session !== null ? `session ${cc.session.slice(0, 8)}` : cc.from === 'terminal' ? 'in a terminal' : `PID ${pid}`)
  const m = modelName(cc.model)
  return `Claude Code · ${where}${m !== '' ? ` (${m})` : ''}`
}

/** Every process, rolled up into apps; web views and console hosts count toward the app that opened them,
 *  and anything Claude or a Claude Code session started (shells, MCP servers, builds) counts toward Claude. */
export function groupApps(s: Stats, fair: boolean): Group[] {
  const byPid = new Map(s.procs.map(p => [p.pid, p]))
  const up = (q: Proc): Proc | undefined => { const qp = byPid.get(q.ppid); return qp !== undefined && !(qp.start > q.start + 1000) ? qp : undefined }
  const out = new Map<string, Group & { best: number }>()
  for (const p of s.procs) {
    const ln = p.name.toLowerCase()
    const par = byPid.get(p.ppid)
    const orphan = par === undefined || (par.start > 0 && p.start > 0 && par.start > p.start + 1000)
    let o = p
    let role = p.role !== undefined ? ROLE_NAMES[p.role] ?? p.role : ''
    let detail = p.cc !== undefined || p.role === 'claude code' ? sessionName(p.cc, p.pid) : p.hint ?? ''
    let sess: number | null = p.role === 'claude code' ? p.pid : null
    if (HOSTS.has(ln) && !orphan) {
      let q: Proc | undefined = par
      let guard = 0
      while (q !== undefined && HOSTS.has(q.name.toLowerCase()) && guard++ < 25) q = up(q)
      if (q !== undefined) { o = q; role = ln === 'msedgewebview2.exe' ? 'web view' : 'console' }
    }
    // Started by Claude: find the nearest Claude process above, and the Claude Code session on the way.
    if (!isClaude(p) && !orphan) {
      let q: Proc | undefined = par
      let guard = 0
      while (q !== undefined && guard++ < 30) {
        if (q.role === 'claude code' && sess === null) sess = q.pid
        if (isClaude(q)) break
        q = up(q)
      }
      if (q !== undefined && isClaude(q)) {
        o = q
        if (role !== 'console' && role !== 'web view') role = sess !== null ? 'tool' : 'MCP server or extension'
      } else sess = null
    }
    const key = o.role === 'claude code' ? 'claude' : o.name.toLowerCase().replace(/\.exe$/, '')
    let g = out.get(key)
    if (g === undefined) { g = { key, exe: o.role === 'claude code' ? 'claude.exe' : o.name, desc: null, best: -1, mem: 0, own: 0, sh: 0, cpu: 0, io: 0, n: 0, procs: [], oldest: 0 }; out.set(key, g) }
    const own = p.name === 'Memory Compression' ? p.ws : p.mem
    const sh = p.shared ?? 0
    g.own += own; g.sh += sh; g.mem += own + (fair ? sh : 0); g.cpu += p.cpu; g.io += p.io; g.n++
    if (p.start > 0 && (g.oldest === 0 || p.start < g.oldest)) g.oldest = p.start
    if (o === p && p.desc !== null && p.role === undefined && own > g.best) { g.desc = p.desc; g.best = own }
    g.procs.push({ pid: p.pid, name: p.name, own, sh, cpu: p.cpu, io: p.io, start: p.start, role, detail, sess, orphan, parent: orphan || par === undefined ? null : par.name })
  }
  // The process the others hang off (Chromium/Electron's browser process) is the app's core.
  for (const g of out.values()) {
    const typed = new Set(g.procs.filter(m => m.role !== '' && m.role !== 'Claude Code').map(m => byPid.get(m.pid)?.ppid))
    for (const m of g.procs) if (m.role === '' && m.name.toLowerCase() === g.exe.toLowerCase() && typed.has(m.pid)) m.role = 'app core'
  }
  return [...out.values()].sort((a, b) => b.mem - a.mem)
}

/** One slice of an app: its windows, graphics, each Claude Code session with its tools, and so on. */
export type Part = { name: string; mem: number; cpu: number; io: number; n: number; note: string }
const PART_OF: Record<string, [string, string]> = {
  window: ['Windows', 'The interface: drawing pages, conversations and panes.'],
  extension: ['Extensions', 'Browser-style extensions.'],
  graphics: ['Graphics', 'Draws the screen. Busy during animations, scrolling, video, and panes that redraw.'],
  'app core': ['App core', 'Runs the app and coordinates the other processes.'],
  'web view': ['Web views', 'Embedded web pages the app shows.'],
  console: ['Consoles', 'Console windows for commands it runs.'],
  'MCP server or extension': ['MCP servers & extensions', 'Tools the app started for itself, such as MCP servers and desktop extensions.'],
}
const HELPERS = new Set(['network', 'background service', 'audio', 'video capture', 'storage', 'media', 'crash reporter', 'helper'])

/** What an app's memory is made of. Claude Code sessions each get their own slice, tools included. */
export function partsOf(g: Group, fair: boolean): Part[] {
  const parts = new Map<string, Part>()
  const add = (name: string, note: string, m: Member): void => {
    let p = parts.get(name)
    if (p === undefined) { p = { name, mem: 0, cpu: 0, io: 0, n: 0, note }; parts.set(name, p) }
    p.mem += m.own + (fair ? m.sh : 0); p.cpu += m.cpu; p.io += m.io; p.n++
  }
  const sessions = new Map(g.procs.filter(m => m.role === 'Claude Code').map(m => [m.pid, m.detail]))
  for (const m of g.procs) {
    if (m.sess !== null && sessions.has(m.sess)) { add(sessions.get(m.sess)!, 'A Claude Code session with the shells, MCP servers and commands it started.', m); continue }
    if (HELPERS.has(m.role)) { add('Helpers', 'Network, audio, background services and the crash reporter.', m); continue }
    const def = PART_OF[m.role]
    if (def !== undefined) { add(def[0], def[1], m); continue }
    add(m.role === 'tool' ? 'Tools' : 'Other processes', '', m)
  }
  return [...parts.values()].sort((a, b) => b.mem - a.mem)
}
const sessionParts = (parts: Part[]): Part[] => parts.filter(p => p.name.startsWith('Claude Code'))

/** "Claude is using 1.2 GB across 15 processes: windows 532 MB, ... 2 Claude Code sessions: ..." */
export function claudeLines(g: Group, fair = true): Line[] {
  const parts = partsOf(g, fair)
  const ss = sessionParts(parts)
  const rest = parts.filter(p => !ss.includes(p) && p.mem >= 5)
  const lines: Line[] = []
  let t = `${label(g)} is using ${fmtMB(g.mem)} across ${g.n} processes`
  if (rest.length > 0) t += `: ${rest.map(p => `${p.name.toLowerCase()} ${fmtMB(p.mem)}`).join(', ')}`
  t += '.'
  if (ss.length > 0) {
    const total = ss.reduce((a, p) => a + p.mem, 0)
    t += ` ${ss.length === 1 ? 'One Claude Code session' : `${ss.length} Claude Code sessions`} use${ss.length === 1 ? 's' : ''} ${fmtMB(total)}: ${ss.map(p => `${p.name.replace(/^Claude Code · /, '')} ${fmtMB(p.mem)}${p.n > 1 ? ` (with ${p.n - 1} tool process${p.n === 2 ? '' : 'es'})` : ''}`).join('; ')}.`
  }
  lines.push({ tag: 'INFO', text: t })
  if (ss.length >= 3) {
    const idle = ss.filter(p => p.cpu < 0.5)
    lines.push({ tag: 'TIDY', text: `${ss.length} Claude Code sessions are running, using ${fmtMB(ss.reduce((a, p) => a + p.mem, 0))}. Each open session keeps its process and its tools in memory${idle.length > 0 ? `, and ${idle.length} of them ${idle.length === 1 ? 'is' : 'are'} idle right now` : ''}. Archiving sessions you're done with gives that back.` })
  }
  const tools = ss.reduce((a, p) => a + Math.max(0, p.n - 1), 0)
  if (tools >= 8) lines.push({ tag: 'TIDY', text: `Claude Code sessions have ${tools} tool processes still running (shells, MCP servers, dev servers or watchers). Long-running ones keep their memory until the session ends.` })
  return lines
}

/** Which part of an app is busy, in a sentence: "mostly graphics (6.4%), which draws the screen..." */
function busiestPart(g: Group): string {
  const parts = partsOf(g, true).slice().sort((a, b) => b.cpu - a.cpu)
  const p = parts[0]
  if (p === undefined || parts.length < 2 || p.cpu < 0.5) return ''
  const what = p.name.startsWith('Claude Code') ? 'which is working on a task: streaming replies, running tools and commands' : p.note !== '' ? p.note.charAt(0).toLowerCase() + p.note.slice(1).replace(/\.$/, '') : ''
  return ` Most of it is ${p.name.startsWith('Claude Code') ? p.name : p.name.toLowerCase()} (${fmtCpu(p.cpu)})${what !== '' ? `: ${what}` : ''}.`
}

/** A hover tip for an app, with what it's made of when that's known. */
export function tipOf(g: Group): string {
  const base = `${label(g)} (${g.exe}): ${fmtMB(g.mem)} memory, ${fmtCpu(g.cpu)} CPU, ${fmtIO(g.io)} I/O, ${g.n} processes`
  const parts = partsOf(g, true).filter(p => p.mem >= 5)
  return parts.length < 2 ? base : `${base}. ${parts.map(p => `${p.name} ${fmtMB(p.mem)}`).join(' · ')}`
}

export const inUse = (s: Stats): number => s.total - s.avail
export const diskActive = (s: Stats): number | null => (s.disk !== undefined && s.disk.disks.length > 0 ? Math.max(...s.disk.disks.map(d => d.active)) : null)
export const totalIO = (s: Stats): number => s.procs.reduce((a, p) => a + p.io, 0)

const KNOWN: [RegExp, string][] = [
  [/^(msmpeng|mpdefendercoreservice|nissrv)$/, 'Microsoft Defender is scanning files. That often follows big downloads, builds or new model files, and it stops by itself.'],
  [/^sentinel/, "SentinelOne endpoint security is scanning. IT manages it, so it can't be paused from here."],
  [/^(searchindexer|searchprotocolhost|searchfilterhost)$/, 'Windows Search is indexing new or changed files.'],
  [/^vmmem/, 'This is work inside the WSL or Docker virtual machine. Run docker stats, or top inside WSL, to see which container or command.'],
  [/^memory compression$/, 'Windows is compressing memory because RAM is short.'],
  [/^system$/, 'This is the Windows kernel and drivers. Sustained System activity usually comes from a driver: VPN, security or storage.'],
  [/^(tiworker|trustedinstaller|msiexec|wuauclt|usocoreworker|mousocoreworker)$/, 'Windows Update or an installer is running.'],
  [/^onedrive/, 'OneDrive is syncing files.'],
  [/^(node|python|pythonw|dotnet|msbuild|cl|link|java|cargo|rustc|go|gradle|npm|bun|deno|vbcscompiler)$/, 'Usually a build, test run, script or dev server.'],
  [/^claude$/, 'Claude is working: streaming replies, running tools or agents.'],
  [/^(msedge|chrome|firefox)$/, "Usually a busy tab or web app. The browser's own task manager (Shift+Esc) shows which one."],
  [/^(ms-teams|teams|zoom|slack)$/, 'Usually a call, screen share or video.'],
  [/^ollama/, 'A local AI model is generating or loading.'],
  [/^(cursor|code|devenv)$/, 'The editor: language servers, indexing or extensions.'],
  [/^sqlservr$/, 'SQL Server is running queries or maintenance.'],
  [/^svchost$/, "A Windows service host. Task Manager's Services tab shows which service."],
  [/^(pangpa|pangps)$/, 'GlobalProtect VPN.'],
  [/^(git|git-remote-https|ssh)$/, 'Git commands. Editors and tools often run these in the background to check repository status.'],
  [/^wmiprvse$/, 'Windows Management Instrumentation answering queries, often from security or monitoring tools polling the system.'],
  [/^(pwsh|powershell|cmd|conhost)$/, 'Scripts or terminals. The process list shows what started each one.'],
]
const explain = (g: Group): string => KNOWN.find(([re]) => re.test(g.key))?.[1] ?? ''
const busiest = (g: Group, m: 'cpu' | 'io'): Member | undefined => g.procs.slice().sort((a, b) => b[m] - a[m])[0]
const seg = (name: string, v: number, sum: number, value: string, color: string): BarSeg => ({ name, value, share: sum > 0 ? v / sum : 0, color })
const NEUTRAL = { kernel: '#6b5a4a', sys: '#7a6655', shared: '#4a4038', hv: '#5f5070', locked: '#e8a33d', avail: '#3a3533', hw: '#141110' }

/** Where in-use memory goes, from the resident counters. */
function accounting(s: Stats, groups: Group[]) {
  const km = s.km
  if (km === undefined || km.pagedRes === null || km.nonpaged === null) return null
  const own = groups.reduce((a, g) => a + g.own, 0)
  const shared = groups.reduce((a, g) => a + g.sh, 0)
  const pools = km.pagedRes + km.nonpaged
  const sys = (km.driverRes ?? 0) + (km.codeRes ?? 0) + (km.cacheRes ?? 0)
  const mod = km.modified ?? 0
  const hv = (km.hvRoot ?? 0) + (s.vms ?? []).reduce((a, v) => a + (v.deposited || 0), 0)
  return { own, shared, pools, sys, mod, hv, locked: inUse(s) - own - shared - pools - sys - mod - hv }
}

export function memorySection(s: Stats, groups: Group[], colorOf: (g: Group) => string): Section {
  const used = inUse(s)
  const pct = Math.round((used / s.total) * 100)
  const top = groups.slice(0, 7)
  const rest = groups.slice(7)
  const A = accounting(s, groups)
  const parts: [string, number, string][] = top.map(g => [label(g), g.mem, colorOf(g)])
  parts.push([`${rest.length} other apps`, rest.reduce((a, g) => a + g.mem, 0), GRAY])
  if (A !== null) {
    parts.push(['Kernel memory pools', A.pools, NEUTRAL.kernel])
    parts.push(['Drivers, system code & file cache', A.sys, NEUTRAL.sys])
    if (A.hv > 30) parts.push(['Hyper-V hypervisor', A.hv, NEUTRAL.hv])
    if (A.locked > 50) parts.push([s.admin ? 'Held outside any process' : 'Not yet explained', A.locked, NEUTRAL.locked])
  }
  parts.push(['Available (cache + free)', s.avail, NEUTRAL.avail])
  const sum = parts.reduce((a, p) => a + p[1], 0)
  const lines: Line[] = []
  lines.push({ tag: 'INFO', text: `${pct}% in use is ${fmtMB(used)} of the ${fmtMB(s.total)} Windows can use. The biggest users are ${groups.slice(0, 3).map(g => `${label(g)} (${fmtMB(g.mem)}, ${g.n} processes)`).join(', ')}.` })
  const claude = groups.find(g => g.key === 'claude')
  if (claude !== undefined && claude.mem > 300) lines.push(...claudeLines(claude))
  if (A !== null && A.locked > 1024) {
    const vms = (s.vms ?? []).map(v => {
      const wsl = /^[0-9a-f-]{36}$/i.test(v.name) && groups.some(g => g.key === 'vmmemwsl')
      const g = groups.find(x => x.key === (wsl ? 'vmmemwsl' : 'vmmem'))
      return `${wsl ? 'the WSL / Docker VM' : v.name} is sized at ${fmtMB(v.mb)} with ${fmtMB(g?.own ?? 0)} showing in its process`
    })
    lines.push({ tag: 'WHY', text: `${fmtMB(A.locked)} is in use but sits in no process, pool or cache: memory a driver or virtual machine holds directly.${vms.length > 0 ? ` Your VMs: ${vms.join('; ')}. Shut one down (wsl --shutdown, or quit the app that owns the other) to see which.` : ''}` })
  }
  if (s.uptime > 3 * 86400) lines.push({ tag: 'WHY', text: `This PC has been on for ${(s.uptime / 86400).toFixed(1)} days without a restart. Long-running apps build up caches and helpers they no longer need.` })
  for (const g of groups.filter(g => g.mem > 700 && g.oldest > 0 && Date.now() - g.oldest > 3 * 86400000 && g.key !== 'system' && g.key !== 'memory compression').slice(0, 2))
    lines.push({ tag: 'WHY', text: `${label(g)} has been open since ${fmtDate(g.oldest)} and holds ${fmtMB(g.mem)} across ${g.n} processes. Reopening it gives most of that back.` })
  const mc = groups.find(g => g.key === 'memory compression')
  if (mc !== undefined && mc.mem > 800) lines.push({ tag: 'WHY', text: `Windows is compressing ${fmtMB(mc.mem)} of app memory to make room, a sign that RAM is short.` })
  if (s.knonpaged > 1400) lines.push({ tag: 'WHY', text: `Drivers hold ${fmtMB(s.knonpaged)} of non-paged memory, which is high (under 1 GB is typical). VPN, security and virtualization drivers are the usual sources.` })
  return { title: `Why is memory at ${pct}%?`, sub: `${fmtMB(used)} in use of ${fmtMB(s.total)} usable.`, badge: null, bar: parts.map(p => seg(p[0], p[1], sum, fmtMB(p[1]), p[2])), lines }
}

export function cpuSection(s: Stats, groups: Group[], colorOf: (g: Group) => string, hot: Map<string, number>, badge: string): Section {
  const byCpu = groups.slice().sort((a, b) => b.cpu - a.cpu)
  const top = byCpu.slice(0, 7).filter(g => g.cpu >= 0.3)
  const rest = byCpu.slice(top.length)
  const appsCpu = byCpu.reduce((a, g) => a + g.cpu, 0)
  const intr = (s.cpux?.interrupt ?? 0) + (s.cpux?.dpc ?? 0)
  const other = Math.max(0, s.cpu - appsCpu - intr)
  const parts: [string, number, string][] = top.map(g => [label(g), g.cpu, colorOf(g)])
  const restCpu = rest.reduce((a, g) => a + g.cpu, 0)
  if (restCpu > 0.2) parts.push(['Other apps', restCpu, GRAY])
  if (intr > 0.3) parts.push(['Interrupts & drivers', intr, NEUTRAL.kernel])
  if (other > 0.5) parts.push(['Not charged to an app', other, NEUTRAL.shared])
  parts.push(['Idle', Math.max(0, 100 - Math.max(s.cpu, appsCpu + intr)), NEUTRAL.avail])
  const sum = parts.reduce((a, p) => a + p[1], 0)
  const lines: Line[] = [{ tag: 'INFO', text: `${Math.round(s.cpu)}% of ${s.cores} cores are busy. The biggest users are ${byCpu.slice(0, 3).map(g => `${label(g)} (${fmtCpu(g.cpu)})`).join(', ')}.` }]
  for (const g of byCpu.slice(0, 4)) {
    if (g.cpu < Math.max(4, s.cpu * 0.08)) continue
    const p = busiest(g, 'cpu')
    const secs = hot.get(g.key) ?? 0
    const part = busiestPart(g)
    const why = part !== '' ? '' : explain(g)
    const who = p === undefined ? '' : `${p.name} (PID ${p.pid}${p.role !== '' ? `, ${p.role}` : ''}${p.detail !== '' && p.role !== 'Claude Code' ? `: ${p.detail}` : ''}, ${fmtCpu(p.cpu)}${p.parent !== null ? `, started by ${p.parent}` : ''})`
    lines.push({ tag: 'WHY', text: `${label(g)} is using ${fmtCpu(g.cpu)}${g.n > 1 && who !== '' ? ` across ${g.n} processes; the busiest is ${who}` : ''}.${part}${secs >= 10 ? ` Busy for ${fmtDur(secs)}.` : ' It just got busy.'}${why !== '' ? ` ${why}` : ''}` })
  }
  if (other > 8) lines.push({ tag: 'WHY', text: `${fmtCpu(other)} isn't charged to any app still running: usually short-lived processes (git commands, scripts, build steps) or Windows itself.` })
  if (intr > 8) lines.push({ tag: 'WHY', text: `Interrupts and driver work take ${fmtCpu(intr)}. Network, VPN, storage and USB drivers are the usual sources.` })
  const maxed = byCpu.flatMap(g => g.procs.map(p => ({ p, g }))).filter(x => x.p.cpu > (100 / s.cores) * 0.9).sort((a, b) => b.p.cpu - a.p.cpu)[0]
  if (maxed !== undefined) lines.push({ tag: 'INFO', text: `${maxed.p.name} (PID ${maxed.p.pid}, part of ${label(maxed.g)}) is maxing out a whole core, typical of a single-threaded task.` })
  if (!lines.some(l => l.tag === 'WHY')) lines.push({ tag: 'INFO', text: 'The load is spread across many apps. No single one stands out.' })
  return { title: `Why is CPU at ${Math.round(s.cpu)}%?`, sub: 'Share of all cores, by app.', badge, bar: parts.map(p => seg(p[0], p[1], sum, fmtCpu(p[1]), p[2])), lines }
}

export function diskSection(s: Stats, groups: Group[], colorOf: (g: Group) => string, hot: Map<string, number>, badge: string): Section {
  const d = s.disk
  const active = diskActive(s) ?? 0
  const read = d?.read ?? 0
  const write = d?.write ?? 0
  const pin = d?.pagesIn ?? 0
  const pout = d?.pagesOut ?? 0
  const paging = pin + pout
  const byIo = groups.slice().sort((a, b) => b.io - a.io)
  const top = byIo.slice(0, 7).filter(g => g.io >= 0.05)
  const appsIo = byIo.reduce((a, g) => a + g.io, 0)
  const parts: [string, number, string][] = top.map(g => [label(g), g.io, colorOf(g)])
  const restIo = byIo.slice(top.length).reduce((a, g) => a + g.io, 0)
  if (restIo > 0.05) parts.push(['Other apps', restIo, GRAY])
  if (paging > 0.5) parts.push(['Page file (memory)', paging, NEUTRAL.locked])
  const sum = parts.reduce((a, p) => a + p[1], 0)
  const lines: Line[] = [{ tag: 'INFO', text: `${(d?.disks ?? []).filter(x => x.active >= 20).map(x => `Disk ${x.name} is busy ${Math.round(x.active)}% of the time`).join('; ') || `The disk is busy ${Math.round(active)}% of the time`}. Reading ${fmtIO(read)}, writing ${fmtIO(write)}.` }]
  if (paging > 2 && (paging > 0.2 * (read + write) || paging > 20))
    lines.push({ tag: 'WHY', text: `Windows is moving ${fmtIO(paging)} between memory and the page file (${fmtIO(pin)} in, ${fmtIO(pout)} out) because RAM is short. Freeing memory would quiet the disk.` })
  for (const g of byIo.slice(0, 4)) {
    if (g.io < Math.max(2, appsIo * 0.15)) continue
    const p = busiest(g, 'io')
    const secs = hot.get(g.key) ?? 0
    const why = explain(g)
    lines.push({ tag: 'WHY', text: `${label(g)} is reading and writing ${fmtIO(g.io)}${g.n > 1 && p !== undefined ? `; the busiest process is ${p.name} (PID ${p.pid}, ${fmtIO(p.io)})` : ''}.${secs >= 10 ? ` Going for ${fmtDur(secs)}.` : ''}${why !== '' ? ` ${why}` : ''}` })
  }
  if (d !== undefined && d.queue !== null && d.queue > 4) lines.push({ tag: 'WHY', text: `${Math.round(d.queue)} requests are waiting for the disk, so apps that need it feel slow until it catches up.` })
  if (!lines.some(l => l.tag === 'WHY')) lines.push({ tag: 'INFO', text: 'No app stands out. Short bursts like this are often Windows housekeeping: indexing, updates or the page file.' })
  lines.push({ tag: 'INFO', text: 'Per-app numbers count every read and write, network included, so treat them as a lead.' })
  return { title: `Why is the disk at ${Math.round(active)}%?`, sub: 'Reads and writes by app.', badge, bar: parts.map(p => seg(p[0], p[1], sum, fmtIO(p[1]), p[2])), lines }
}
