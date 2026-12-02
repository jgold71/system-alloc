// The collector's data, grouped into apps, and the plain-English "why" sections for memory, CPU and disk.
// The same rules as the System Allocation page (system-alloc.html), written for the pane.
import type { BarSeg, Line, Section } from '../../types'

export type Proc = {
  pid: number; ppid: number; name: string; desc: string | null
  mem: number; ws: number; commit: number; shared: number | null
  cpu: number; io: number; start: number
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
export type Member = { pid: number; name: string; own: number; sh: number; cpu: number; io: number; start: number; role: string; orphan: boolean; parent: string | null }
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

/** Every process, rolled up into apps; web views and console hosts count toward the app that opened them. */
export function groupApps(s: Stats, fair: boolean): Group[] {
  const byPid = new Map(s.procs.map(p => [p.pid, p]))
  const out = new Map<string, Group & { best: number }>()
  for (const p of s.procs) {
    const ln = p.name.toLowerCase()
    const par = byPid.get(p.ppid)
    const orphan = par === undefined || (par.start > 0 && p.start > 0 && par.start > p.start + 1000)
    let o = p
    let role = ''
    if (HOSTS.has(ln) && !orphan) {
      let q: Proc | undefined = par
      let guard = 0
      while (q !== undefined && HOSTS.has(q.name.toLowerCase()) && guard++ < 25) {
        const qp: Proc | undefined = byPid.get(q.ppid)
        q = qp !== undefined && !(qp.start > q.start + 1000) ? qp : undefined
      }
      if (q !== undefined) { o = q; role = ln === 'msedgewebview2.exe' ? 'web view' : 'console' }
    }
    const key = o.name.toLowerCase().replace(/\.exe$/, '')
    let g = out.get(key)
    if (g === undefined) { g = { key, exe: o.name, desc: null, best: -1, mem: 0, own: 0, sh: 0, cpu: 0, io: 0, n: 0, procs: [], oldest: 0 }; out.set(key, g) }
    const own = p.name === 'Memory Compression' ? p.ws : p.mem
    const sh = p.shared ?? 0
    g.own += own; g.sh += sh; g.mem += own + (fair ? sh : 0); g.cpu += p.cpu; g.io += p.io; g.n++
    if (p.start > 0 && (g.oldest === 0 || p.start < g.oldest)) g.oldest = p.start
    if (o === p && p.desc !== null && own > g.best) { g.desc = p.desc; g.best = own }
    g.procs.push({ pid: p.pid, name: p.name, own, sh, cpu: p.cpu, io: p.io, start: p.start, role, orphan, parent: orphan || par === undefined ? null : par.name })
  }
  return [...out.values()].sort((a, b) => b.mem - a.mem)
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
    const why = explain(g)
    lines.push({ tag: 'WHY', text: `${label(g)} is using ${fmtCpu(g.cpu)}${g.n > 1 && p !== undefined ? ` across ${g.n} processes; the busiest is ${p.name} (PID ${p.pid}, ${fmtCpu(p.cpu)}${p.parent !== null ? `, started by ${p.parent}` : ''})` : ''}.${secs >= 10 ? ` Busy for ${fmtDur(secs)}.` : ' It just got busy.'}${why !== '' ? ` ${why}` : ''}` })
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
