// The collector's data, grouped into apps, and the plain-English "why" sections for memory, CPU and disk.
// The same rules as the System Allocation page (system-alloc.html), written for the pane.
import type { BarSeg, Line, Section } from '../../types'

/** A Claude Code session, from its command line: who started it, its model, session id and project folder name. */
export type CC = { from: 'app' | 'terminal'; model: string | null; session: string | null; project: string | null; ver: string | null }
/** A subagent running inside a Claude Code session (it has no process of its own). */
export type Agent = { type: string | null; desc: string | null; model: string | null; bg: boolean; depth: number; since: number }
export type Proc = {
  pid: number; ppid: number; name: string; desc: string | null
  mem: number; ws: number; commit: number; shared: number | null
  cpu: number; io: number; start: number
  /** Chromium/Electron process type (renderer, gpu, network...) or 'claude code'. */
  role?: string
  /** The package or script a runtime (node, python, java...) is running. */
  hint?: string
  cc?: CC
  /** Subagents running inside this Claude Code session. */
  agents?: Agent[]
  /** For an Android emulator: the RAM (MB) its AVD gives the guest. */
  guest?: number
  /** The collector itself. */
  self?: boolean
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
export type Member = { pid: number; name: string; own: number; sh: number; cpu: number; io: number; start: number; role: string; detail: string; sess: number | null; agents: Agent[]; guest: number; self: boolean; orphan: boolean; parent: string | null }
/** `dev` is set for a recognised developer tool: what it is, in a sentence. */
export type Group = { key: string; exe: string; desc: string | null; mem: number; own: number; sh: number; cpu: number; io: number; n: number; oldest: number; procs: Member[]; dev: string | null }

/** Developer tools, recognised by process and named, with what each one is. `absorb`: whatever it starts counts toward it. */
type Dev = { key: string; label: string; note: string; absorb: boolean; test: (p: Proc) => boolean }
const JAVA = /^javaw?\.exe$/i
export const DEV: Dev[] = [
  { key: 'android emulator', label: 'Android Emulator', absorb: true, test: p => /^(qemu-system-[^.]+|emulator|emulator64-[^.]+|netsimd)\.exe$/i.test(p.name),
    note: "An Android emulator. The RAM its AVD gives the guest is held through the hypervisor, so part of it doesn't show in its process." },
  { key: 'adb', label: 'Android Debug Bridge', absorb: false, test: p => /^adb\.exe$/i.test(p.name),
    note: 'The Android Debug Bridge server, which Android Studio and the emulator keep running.' },
  { key: 'gradle', label: 'Gradle daemon', absorb: false, test: p => JAVA.test(p.name) && /GradleDaemon|GradleWorkerMain|gradle-daemon|GradleMain|gradle-launcher/i.test(p.hint ?? ''),
    note: 'Gradle keeps daemons running between builds, and each holds its memory until it has been idle for about 3 hours.' },
  { key: 'kotlin daemon', label: 'Kotlin compile daemon', absorb: false, test: p => JAVA.test(p.name) && /KotlinCompileDaemon|kotlin-daemon/i.test(p.hint ?? ''),
    note: "Kotlin's compile daemon, started by Gradle builds. It stops by itself after it has been idle for a while." },
  { key: 'wsl', label: 'WSL', absorb: false, test: p => /^(wsl|wslhost|wslservice|wslrelay)\.exe$/i.test(p.name) || /^vmmemwsl$/i.test(p.name),
    note: 'Windows Subsystem for Linux. Linux apps and Docker containers run inside its virtual machine, which holds their memory.' },
  { key: 'docker', label: 'Docker Desktop', absorb: true, test: p => /^(docker desktop|com\.docker\.[^.]+|docker|docker-[^.]+|dockerd|vpnkit[^.]*)\.exe$/i.test(p.name),
    note: 'Docker Desktop. Its containers run inside the WSL VM, so their memory shows there, not here.' },
]
const devOf = (p: Proc): Dev | undefined => DEV.find(d => d.test(p))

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
const CHROMIUM = new Set(Object.values(ROLE_NAMES).filter(r => r !== 'Claude Code'))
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
    // A developer tool, or something one of them started (the emulator's helpers, Docker's backends)
    let dev = devOf(p) ?? (o !== p ? devOf(o) : undefined)
    if (dev === undefined && !orphan) {
      let q: Proc | undefined = par
      let guard = 0
      while (q !== undefined && guard++ < 12) {
        const d = devOf(q)
        if (d !== undefined) { if (d.absorb) dev = d; break }
        q = up(q)
      }
    }
    // Started by Claude: find the nearest Claude process above, and the Claude Code session on the way.
    if (dev === undefined && !isClaude(p) && !orphan) {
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
    const key = dev !== undefined ? dev.key : o.role === 'claude code' ? 'claude' : o.name.toLowerCase().replace(/\.exe$/, '')
    let g = out.get(key)
    if (g === undefined) {
      g = { key, exe: dev !== undefined ? p.name : o.role === 'claude code' ? 'claude.exe' : o.name, desc: dev?.label ?? null, best: dev !== undefined ? Infinity : -1, mem: 0, own: 0, sh: 0, cpu: 0, io: 0, n: 0, procs: [], oldest: 0, dev: dev?.note ?? null }
      out.set(key, g)
    }
    if (dev !== undefined && devOf(p) === undefined && role === '') role = 'helper process'
    const own = p.name === 'Memory Compression' ? p.ws : p.mem
    const sh = p.shared ?? 0
    g.own += own; g.sh += sh; g.mem += own + (fair ? sh : 0); g.cpu += p.cpu; g.io += p.io; g.n++
    if (p.start > 0 && (g.oldest === 0 || p.start < g.oldest)) g.oldest = p.start
    if (o === p && p.desc !== null && p.role === undefined && own > g.best) { g.desc = p.desc; g.best = own }
    g.procs.push({ pid: p.pid, name: p.name, own, sh, cpu: p.cpu, io: p.io, start: p.start, role, detail, sess, agents: p.agents ?? [], guest: p.guest ?? 0, self: p.self === true, orphan, parent: orphan || par === undefined ? null : par.name })
  }
  // The process the others hang off (Chromium/Electron's browser process) is the app's core.
  for (const g of out.values()) {
    const typed = new Set(g.procs.filter(m => CHROMIUM.has(m.role)).map(m => byPid.get(m.pid)?.ppid))
    for (const m of g.procs) if (m.role === '' && m.name.toLowerCase() === g.exe.toLowerCase() && typed.has(m.pid)) m.role = 'app core'
  }
  return [...out.values()].sort((a, b) => b.mem - a.mem)
}

/** One slice of an app: its windows, graphics, each Claude Code session with its tools, and so on. */
export type Part = { name: string; mem: number; cpu: number; io: number; n: number; note: string; agents: Agent[] }

/** 'running 2 subagents: web-fetch "Check docs" (Haiku 5.5), Explore "Find auth code" (Opus 5.5)' */
export function agentsText(agents: Agent[], max = 3): string {
  if (agents.length === 0) return ''
  const one = (a: Agent): string => {
    const m = modelName(a.model)
    return `${a.type ?? 'agent'}${a.desc !== null && a.desc !== '' ? ` "${a.desc}"` : ''}${m !== '' ? ` (${m})` : ''}${a.bg ? ' in the background' : ''}`
  }
  const shown = agents.slice(0, max).map(one).join(', ')
  return `running ${agents.length === 1 ? 'a subagent' : `${agents.length} subagents`}: ${shown}${agents.length > max ? `, and ${agents.length - max} more` : ''}`
}
const PART_OF: Record<string, [string, string]> = {
  window: ['Windows', 'The interface: drawing pages, conversations and panes.'],
  extension: ['Extensions', 'Browser-style extensions.'],
  graphics: ['Graphics', 'Draws the screen. Busy during animations, scrolling, video, and panes that redraw.'],
  'app core': ['App core', 'Runs the app and coordinates the other processes.'],
  'web view': ['Web views', 'Embedded web pages the app shows.'],
  console: ['Consoles', 'Console windows for commands it runs.'],
  'MCP server or extension': ['MCP servers & extensions', 'Tools the app started for itself, such as MCP servers and desktop extensions.'],
}
const HELPERS = new Set(['network', 'background service', 'audio', 'video capture', 'storage', 'media', 'crash reporter', 'helper', 'helper process'])

/** What an app's memory is made of. Claude Code sessions each get their own slice, tools included. */
export function partsOf(g: Group, fair: boolean): Part[] {
  const parts = new Map<string, Part>()
  const add = (name: string, note: string, m: Member): void => {
    let p = parts.get(name)
    if (p === undefined) { p = { name, mem: 0, cpu: 0, io: 0, n: 0, note, agents: [] }; parts.set(name, p) }
    p.mem += m.own + (fair ? m.sh : 0); p.cpu += m.cpu; p.io += m.io; p.n++
    p.agents.push(...m.agents)
  }
  const sessions = new Map(g.procs.filter(m => m.role === 'Claude Code').map(m => [m.pid, m.detail]))
  for (const m of g.procs) {
    if (m.sess !== null && sessions.has(m.sess)) { add(sessions.get(m.sess)!, 'A Claude Code session with the shells, MCP servers and commands it started.', m); continue }
    if (HELPERS.has(m.role)) { add('Helpers', 'Network, audio, background services and the crash reporter.', m); continue }
    const def = PART_OF[m.role]
    if (def !== undefined) { add(def[0], def[1], m); continue }
    // A runtime's processes split by what each runs: node by package, java by main class
    if (m.detail !== '' && (m.role === '' || m.role === 'tool')) { add(m.detail, '', m); continue }
    add(m.role === 'tool' ? 'Tools' : 'Other processes', '', m)
  }
  return [...parts.values()].sort((a, b) => b.mem - a.mem)
}

/* ---------- Turning findings into actions ---------- */

/** What the caller (the pane, or the window) remembers between readings: each app's memory over the last
 *  90 minutes, for spotting steady growth, and how long each has been idle. */
export type Tracker = { hist: Map<string, { t: number; mem: number }[]>; idle: Map<string, number>; lastT: number }
export const newTracker = (): Tracker => ({ hist: new Map(), idle: new Map(), lastT: 0 })
export function track(tr: Tracker, groups: Group[], now: number): void {
  const dt = tr.lastT > 0 ? Math.min(60, (now - tr.lastT) / 1000) : 0
  tr.lastT = now
  const keys = new Set(groups.map(g => g.key))
  for (const g of groups) {
    tr.idle.set(g.key, g.cpu < 0.3 ? (tr.idle.get(g.key) ?? 0) + dt : 0)
    let h = tr.hist.get(g.key)
    if (h === undefined) { h = []; tr.hist.set(g.key, h) }
    const lastPoint = h[h.length - 1]
    if (lastPoint === undefined || now - lastPoint.t >= 30000) {
      h.push({ t: now, mem: g.own })
      while (h.length > 0 && now - h[0]!.t > 90 * 60000) h.shift()
    }
  }
  for (const k of [...tr.hist.keys()]) if (!keys.has(k)) { tr.hist.delete(k); tr.idle.delete(k) }
}

/** Apps whose memory has climbed steadily: at least 300 MB and 30% over 15+ minutes, each third higher
 *  than the one before, and still near the top. */
export type Leak = { key: string; from: number; to: number; mins: number }
const NO_LEAK = new Set(['system', 'memory compression', 'wsl', 'android emulator', 'vmmem'])
export function leaks(tr: Tracker, groups: Group[]): Leak[] {
  const out: Leak[] = []
  for (const g of groups) {
    const h = tr.hist.get(g.key)
    if (h === undefined || h.length < 10 || NO_LEAK.has(g.key)) continue
    const first = h[0]!, last = h[h.length - 1]!
    const mins = (last.t - first.t) / 60000
    if (mins < 15) continue
    const third = Math.floor(h.length / 3)
    const avg = (a: { mem: number }[]): number => a.reduce((s, p) => s + p.mem, 0) / a.length
    const [a, b, c] = [avg(h.slice(0, third)), avg(h.slice(third, 2 * third)), avg(h.slice(2 * third))]
    const low = Math.min(...h.slice(0, third).map(p => p.mem))
    const high = Math.max(...h.map(p => p.mem))
    if (a < b && b < c && last.mem >= high * 0.95 && last.mem - low >= 300 && last.mem >= low * 1.3)
      out.push({ key: g.key, from: low, to: last.mem, mins: Math.round(mins) })
  }
  return out
}

/** One thing the person can do, what it frees, and how. Nothing here is ever done for them. */
export type Action = { title: string; mb: number; upTo: boolean; how: string; cmd: string | null }
const LEFTOVER = new Set(['node.exe', 'pwsh.exe', 'powershell.exe', 'cmd.exe', 'conhost.exe', 'python.exe', 'bash.exe', 'uv.exe', 'npx.exe'])
// Windows' own processes, never suggested for closing
const QUIET = /^(system|registry|memory compression|secure system|dwm|explorer|svchost|csrss|lsass|services|wininit|winlogon|smss|fontdrvhost|searchhost|searchindexer|startmenuexperiencehost|shellexperiencehost|textinputhost|ctfmon|sihost|taskhostw|runtimebroker|msmpeng|nissrv|mpdefendercoreservice|.*svc|.*service|vmmem.*|audiodg|spoolsv|dllhost|wmiprvse|lockapp|widgets|widgetservice|phoneexperiencehost|idle)$/i
const WSL_VM = /^[0-9a-f-]{36}$/i

export function actions(s: Stats, groups: Group[], tr?: Tracker): Action[] {
  const out: Action[] = []
  const get = (k: string): Group | undefined => groups.find(x => x.key === k)

  const emu = get('android emulator')
  if (emu !== undefined) {
    const es = emulators(groups)
    const extra = es.reduce((a, e) => a + Math.max(0, e.guest - e.visible), 0)
    out.push({ title: `Close the Android emulator${es.length > 0 ? ` (${es.map(e => e.avd).join(', ')})` : ''}`, mb: emu.mem + extra, upTo: extra > 0,
      how: "Close its window when you aren't testing on it, or stop it from a terminal.", cmd: 'adb emu kill' })
  }
  const gr = get('gradle')
  if (gr !== undefined && gr.mem > 100)
    out.push({ title: `Stop ${gr.n === 1 ? 'the Gradle daemon' : `${gr.n} Gradle daemons`}`, mb: gr.mem, upTo: false,
      how: `${gr.n === 1 ? 'It starts' : 'They start'} again with your next build. Run this in your project folder; it stops the daemons of that Gradle version.`, cmd: '.\\gradlew --stop' })
  const kt = get('kotlin daemon')
  if (kt !== undefined && kt.mem > 100)
    out.push({ title: 'Stop the Kotlin compile daemon', mb: kt.mem, upTo: false, how: 'Your next build starts it again.', cmd: `Stop-Process -Id ${kt.procs.map(m => m.pid).join(',')}` })
  const wsl = get('wsl')
  if (wsl !== undefined && hasProc(groups, 'vmmemwsl')) {
    const vm = (s.vms ?? []).filter(v => WSL_VM.test(v.name)).reduce((a, v) => a + v.mb, 0)
    out.push({ title: 'Shut down WSL', mb: Math.max(vm, wsl.mem), upTo: true,
      how: `This stops every Linux distro${get('docker') !== undefined ? " and Docker Desktop's engine" : ''}. They start again the next time you use them.`, cmd: 'wsl --shutdown' })
  }
  const dk = get('docker')
  if (dk !== undefined && dk.mem > 150)
    out.push({ title: 'Quit Docker Desktop', mb: dk.mem, upTo: true,
      how: 'Quit it from its tray icon: its containers stop and the WSL VM can give their memory back. To see which containers use the most first:', cmd: 'docker stats --no-stream' })

  const cl = get('claude')
  if (cl !== undefined) {
    const ss = sessionParts(partsOf(cl, true))
    const idle = ss.filter(p => p.cpu < 0.5 && p.agents.length === 0)
    if (ss.length >= 2 && idle.length > 0)
      out.push({ title: `Archive idle Claude Code sessions`, mb: idle.reduce((a, p) => a + p.mem, 0), upTo: false,
        how: `${idle.length} of ${ss.length} sessions are idle right now: ${idle.map(p => p.name.replace(/^Claude Code · /, '')).join(', ')}. Archive the ones you're done with in the Claude app; each takes its tools with it.`, cmd: null })
  }

  const left = groups.flatMap(g => g.procs).filter(m => m.orphan && !m.self && LEFTOVER.has(m.name.toLowerCase()))
  const leftMb = left.reduce((a, m) => a + m.own, 0)
  if (left.length >= 2 && leftMb >= 50)
    out.push({ title: `Stop ${left.length} leftover shell and Node processes`, mb: leftMb, upTo: false,
      how: `The terminal or tool that started them has closed: ${left.slice(0, 6).map(m => `${m.name}${m.detail !== '' ? ` (${m.detail})` : ''} PID ${m.pid}`).join(', ')}${left.length > 6 ? ', ...' : ''}. Check none is something you still use, such as a dev server.`,
      cmd: `Stop-Process -Id ${left.map(m => m.pid).join(',')}` })

  if (tr !== undefined) for (const l of leaks(tr, groups)) {
    const g = get(l.key)
    if (g !== undefined) out.push({ title: `Restart ${label(g)}`, mb: l.to - l.from, upTo: false,
      how: `It grew from ${fmtMB(l.from)} to ${fmtMB(l.to)} in ${l.mins} minutes and is still growing. If it isn't doing more work, that can be a leak, and restarting it gives the memory back.`, cmd: null })
  }
  for (const g of groups.filter(x => x.mem > 700 && x.oldest > 0 && Date.now() - x.oldest > 3 * 86400000 && !QUIET.test(x.key) && x.dev === null && x.key !== 'claude'))
    out.push({ title: `Restart ${label(g)}`, mb: g.mem, upTo: true, how: `It has been open since ${fmtDate(g.oldest)}, and long-running apps build up memory they no longer need.`, cmd: null })
  if (tr !== undefined) for (const g of groups) {
    const idle = tr.idle.get(g.key) ?? 0
    if (g.mem >= 800 && idle >= 600 && !QUIET.test(g.key) && g.key !== 'claude' && g.dev === null)
      out.push({ title: `Quit ${label(g)} if you're not using it`, mb: g.mem, upTo: false, how: `It has been idle for ${fmtDur(Math.round(idle))}.`, cmd: null })
  }

  // One per title (the bigger), biggest first
  const best = new Map<string, Action>()
  for (const a of out) { const b = best.get(a.title); if (b === undefined || a.mb > b.mb) best.set(a.title, a) }
  return [...best.values()].filter(a => a.mb >= 50).sort((a, b) => b.mb - a.mb).slice(0, 6)
}

const GREENS = ['#2f9e5a', '#3fbf6a', '#5fcf85', '#82dba0', '#a5e6bb', '#c8f0d5']
/** "Free up memory": the actions, ranked by what each frees, as a section. null when there's nothing worth doing. */
export function actionsSection(s: Stats, groups: Group[], tr?: Tracker): Section | null {
  const acts = actions(s, groups, tr)
  if (acts.length === 0) return null
  const used = inUse(s)
  const total = acts.reduce((a, x) => a + x.mb, 0)
  const bar: BarSeg[] = acts.map((a, i) => seg(a.title, Math.min(a.mb, used), used, fmtMB(a.mb), GREENS[i] ?? GREENS[5]!))
  const rest = Math.max(0, used - acts.reduce((a, x) => a + Math.min(x.mb, used), 0))
  bar.push(seg('Stays in use', rest, used, fmtMB(rest), NEUTRAL.avail))
  return {
    title: `Free up memory: ${acts.some(a => a.upTo) ? 'up to ' : 'about '}${fmtMB(total)}`,
    sub: 'Ranked by what each frees. Nothing here is done for you.',
    badge: null, bar,
    lines: acts.map(a => ({ tag: 'TIDY', text: `${a.title}: frees ${a.upTo ? 'up to' : 'about'} ${fmtMB(a.mb)}. ${a.how}${a.cmd !== null ? ` Run: ${a.cmd}` : ''}` })),
  }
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
    const extra = (p: Part): string => {
      const bits = [p.n > 1 ? `with ${p.n - 1} tool process${p.n === 2 ? '' : 'es'}` : '', agentsText(p.agents)].filter(b => b !== '')
      return bits.length > 0 ? ` (${bits.join('; ')})` : ''
    }
    t += ` ${ss.length === 1 ? 'One Claude Code session' : `${ss.length} Claude Code sessions`} use${ss.length === 1 ? 's' : ''} ${fmtMB(total)}: ${ss.map(p => `${p.name.replace(/^Claude Code · /, '')} ${fmtMB(p.mem)}${extra(p)}`).join('; ')}.`
    const agents = ss.reduce((a, p) => a + p.agents.length, 0)
    if (agents > 0) t += ` Subagents run inside their session's process, so their memory and CPU are part of the session's.`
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
  const what = p.name.startsWith('Claude Code')
    ? `which is working on a task: streaming replies, running tools and commands${p.agents.length > 0 ? `, and ${agentsText(p.agents, 2)}` : ''}`
    : p.note !== '' ? p.note.charAt(0).toLowerCase() + p.note.slice(1).replace(/\.$/, '') : ''
  return ` Most of it is ${p.name.startsWith('Claude Code') || p.note === '' ? p.name : p.name.toLowerCase()} (${fmtCpu(p.cpu)})${what !== '' ? `: ${what}` : ''}.`
}

/** A hover tip for an app, with what it's made of when that's known. */
export function tipOf(g: Group): string {
  const base = `${label(g)} (${g.exe}): ${fmtMB(g.mem)} memory, ${fmtCpu(g.cpu)} CPU, ${fmtIO(g.io)} I/O, ${g.n} processes`
  const parts = partsOf(g, true).filter(p => p.mem >= 5)
  return parts.length < 2 ? base : `${base}. ${parts.map(p => `${p.name} ${fmtMB(p.mem)}${p.agents.length > 0 ? ` (${p.agents.length} subagent${p.agents.length === 1 ? '' : 's'})` : ''}`).join(' · ')}`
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
const explain = (g: Group): string => g.dev ?? KNOWN.find(([re]) => re.test(g.key))?.[1] ?? ''
/** Own memory of every process with this exe name (no .exe), wherever it was grouped. */
const ownOf = (groups: Group[], exe: string): number => groups.reduce((a, g) => a + g.procs.filter(m => m.name.toLowerCase().replace(/\.exe$/, '') === exe).reduce((b, m) => b + m.own, 0), 0)
const hasProc = (groups: Group[], exe: string): boolean => groups.some(g => g.procs.some(m => m.name.toLowerCase().replace(/\.exe$/, '') === exe))
/** Running emulators: AVD name, the guest RAM it was given, and what shows in its qemu process. */
function emulators(groups: Group[]): { avd: string; guest: number; visible: number }[] {
  const g = groups.find(x => x.key === 'android emulator')
  if (g === undefined) return []
  return g.procs.filter(m => /^qemu-system/i.test(m.name)).map(m => ({ avd: m.detail !== '' ? m.detail : 'an AVD', guest: m.guest, visible: m.own }))
}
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
      const wsl = /^[0-9a-f-]{36}$/i.test(v.name) && hasProc(groups, 'vmmemwsl')
      return `${wsl ? 'the WSL / Docker VM' : v.name} is sized at ${fmtMB(v.mb)} with ${fmtMB(ownOf(groups, wsl ? 'vmmemwsl' : 'vmmem'))} showing in its process`
    })
    const emus = emulators(groups).filter(e => e.guest > e.visible)
      .map(e => `the Android emulator (${e.avd}) gives its guest ${fmtMB(e.guest)} with ${fmtMB(e.visible)} showing in its process`)
    const holders = [...vms, ...emus]
    lines.push({ tag: 'WHY', text: `${fmtMB(A.locked)} is in use but sits in no process, pool or cache: memory a driver or virtual machine holds directly.${holders.length > 0 ? ` Likely holders: ${holders.join('; ')}. Shut one down (wsl --shutdown, close the emulator, or quit the app that owns the VM) to see which.` : ''}` })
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
