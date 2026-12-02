// System Allocation in a pane beside the chat.
// Reads the collector (skills/system-alloc-explain/scripts) at localhost:8765 every 2 seconds, starting it if needed,
// and draws the chosen view as animated SVG (desktop) or as text bars (terminal), with the "why" sections under it.
import { atom, read, update } from 'claude-code'
import type { Hook, Register } from 'claude-code'

import type { BarSeg, Frame, Layer, Prefs, Section, View } from '../types'
import { GRAY, PALETTE, actions, actionsSection, cpuSection, diskActive, diskSection, fmtIO, fmtMB, groupApps, inUse, label, memorySection, newTracker, tipOf, totalIO, track } from './lib/model'
import type { Group, Stats } from './lib/model'
import { desk, lava, orbit } from './lib/scenes'
import type { Item, Prev } from './lib/scenes'

type Host = Parameters<Hook<'session.start'>>[0]

const PANE = 'system-alloc'
const TITLE = 'System Allocation'
const COMMAND = 'system-alloc'
const STATS_URL = 'http://localhost:8765/api/stats'
const TICK_MS = 2000
// Its own cost: each layer is a whole animated drawing stacked over the last, so keep two (enough that a new
// one never shows a gap while it paints). Calm mode reads every 4 seconds; hidden or minimized, every 10.
const LAYERS = 2
const CALM_EVERY = 2
const HIDDEN_EVERY = 5
// Looping animations (bobbing, wobble, sparks, pulses): calm mode, and the drawing under the layers, drop them
const LOOPS = /<(animate|animateTransform|animateMotion)\b[^>]*repeatCount="indefinite"[^>]*\/>/g
const still = (svg: string): string => svg.replace(LOOPS, '')
const PX_PER_COLUMN = 8.6
const SVG_LIMIT = 130000
const VIEWS: Record<View, string> = { blob: 'Blob', orb: 'Orbit', blox: 'Blox' }
const TAG_COLOR = { WHY: '#e8a33d', TIDY: '#3fbf6a', INFO: '#9d8d7b' } as const

const emptyFrame = (view: View = 'blob'): Frame => ({ view, rest: null, layers: [], head: null, sections: [], note: 'Reading this PC…', glance: 'System Allocation: reading this PC…' })
// Bump a tag when the stored value's idea changes: a value under another tag reads as the initial one.
// -2: the view codes became blob / orb / blox.
const frameAtom = atom({ plugin: 'system-alloc', key: 'frame' } as const, emptyFrame(), { shape: 'frame-2' })
const initialPrefs: Prefs = { view: 'blob', open: false, pinCpu: false, pinDisk: false }
const prefsAtom = atom({ plugin: 'system-alloc', key: 'prefs' } as const, initialPrefs, { shape: 'prefs-2' })
const calmAtom = atom({ plugin: 'system-alloc', key: 'calm' } as const, false, { shape: 'calm-1' })
const statusAtom = atom({ plugin: 'system-alloc', key: 'statusLine' } as const, true, { shape: 'status-1' })

/* ---------- Claude, aware of the machine ----------
   The status line keeps memory and the biggest app in view. Before a heavy command (a build, an install,
   containers, an emulator) runs while memory is at 85% or more, a toast tells the person, and Claude reads a
   note after the result with what's using memory and the quickest thing to free. Nothing is ever blocked,
   and with no collector running nothing is said. */
const STATUS_MS = 30000
const HEAVY_AT = 85
const HEAVY_GAP_MS = 10 * 60000
const HEAVY: [RegExp, string][] = [
  [/\bgradlew?(\.bat)?\b.*\b(build|assemble\w*|bundle\w*|test\w*|check|install\w*|connected\w*)\b/i, 'a Gradle build'],
  [/\bdocker(-compose|\s+compose)?\b.*\b(build|up|run)\b/i, 'Docker'],
  [/\b(npm|pnpm|yarn|bun)\b.*\b(install|ci|build|test|dev|start)\b/i, 'a JavaScript build or install'],
  [/\b(cargo)\b.*\b(build|test|run|check)\b/i, 'a Rust build'],
  [/\b(dotnet)\b.*\b(build|test|run|publish)\b|\bmsbuild\b/i, 'a .NET build'],
  [/\bmvnw?\b.*\b(package|install|test|verify|compile)\b/i, 'a Maven build'],
  [/\b(bazel|bazelisk)\b.*\b(build|test|run)\b/i, 'a Bazel build'],
  [/\bemulator(\.exe)?\b.*-avd\b/i, 'an Android emulator'],
  [/\b(next|vite|webpack|tsc)\b.*\bbuild\b|\bwebpack\b/i, 'a web build'],
]
let statusTimer: { cancel: () => void } | null = null
const lastHeavyWarn = new Map<string, number>()

async function fetchStats($: Host): Promise<Stats | null> {
  try {
    const r = await $.http.fetch(STATS_URL)
    return r.ok ? JSON.parse(r.text) as Stats : null
  } catch { return null }
}
/** "MEM 94% · top: Android Studio 2.7 GB · close the emulator: frees 2.6 GB" */
function statusText(s: Stats, groups: Group[]): string {
  const pct = Math.round((inUse(s) / s.total) * 100)
  const top = groups[0]
  let t = `MEM ${pct}%${top !== undefined ? ` · top: ${label(top)} ${fmtMB(top.mem)}` : ''}`
  if (pct >= HEAVY_AT) {
    const best = actions(s, groups, tracker)[0]
    if (best !== undefined) t += ` · ${best.title.charAt(0).toLowerCase()}${best.title.slice(1)}: frees ${best.upTo ? 'up to ' : ''}${fmtMB(best.mb)}`
  }
  return t
}
async function showStatus($: Host, s: Stats | null, groups?: Group[]): Promise<void> {
  if (!(await read($, statusAtom)) || s === null) { $.ui.status(undefined); return }
  $.ui.status(statusText(s, groups ?? groupApps(s, true)))
}
// While the pane is closed, refresh the status line every 30 seconds (the pane does it while open)
async function statusTick($: Host): Promise<void> {
  if (timer !== null) return
  await showStatus($, await fetchStats($))
}

// The module's own memory: it starts over on a reload, which only costs one redraw.
let timer: { cancel: () => void } | null = null
let busy = false
let ticks = 0
let readNow = false
let placement: 'dock' | 'inline' | 'widget' = 'dock'
let last: Stats | null = null
let paneColumns = 90
let prevScene: Prev = new Map()
let sceneView: View | null = null
let lastStartTry = 0
let frame: Frame = emptyFrame()
const slots = new Map<string, number>()
const seats = new Map<string, number>()
let seatCount = 12
const cpuHot = new Map<string, number>()
const ioHot = new Map<string, number>()
const recent = { cpu: [] as number[], disk: [] as number[], cpuOn: false, diskOn: false }
const tracker = newTracker()
// The high-memory alert: memory at 90% or more for a minute sends one notification, then waits until
// memory has dropped below 85% (and at least 30 minutes have passed) before it can send another.
const ALERT_AT = 90, ALERT_CLEAR = 85, ALERT_HOLD_MS = 60000, ALERT_GAP_MS = 30 * 60000
const alert = { highSince: 0, armed: true, lastAt: 0 }

async function maybeAlert($: Host, s: Stats, groups: Group[], now: number): Promise<void> {
  const pct = (inUse(s) / s.total) * 100
  if (pct < ALERT_CLEAR) { alert.highSince = 0; alert.armed = true; return }
  if (pct < ALERT_AT) { alert.highSince = 0; return }
  if (alert.highSince === 0) alert.highSince = now
  if (!alert.armed || now - alert.highSince < ALERT_HOLD_MS || now - alert.lastAt < ALERT_GAP_MS) return
  alert.armed = false
  alert.lastAt = now
  const top = groups.slice(0, 3).map(g => `${label(g)} ${fmtMB(g.mem)}`).join(', ')
  const best = actions(s, groups, tracker)[0]
  const text = `Memory has been at ${Math.round(pct)}% for a minute. Biggest: ${top}.${best !== undefined ? ` Quickest win: ${best.title.charAt(0).toLowerCase()}${best.title.slice(1)} (frees ${best.upTo ? 'up to' : 'about'} ${fmtMB(best.mb)}).` : ''}`
  try {
    const sent = await $.ui.notify(text, { title: 'Memory is running out' })
    if (!sent.isSent) $.ui.toast(text, { timeoutMs: 10000 })
  } catch { $.ui.toast(text, { timeoutMs: 10000 }) }
}

const parseView = (a: string): View | null =>
  /^(blob|bl|lava|lamp|lava ?lamp)$/.test(a) ? 'blob' : /^(orb|orbit)$/.test(a) ? 'orb' : /^(blox|tet|desk|mix|mixing|mixing ?desk)$/.test(a) ? 'blox' : null

// The seven biggest memory users each keep a color while they stay in the top seven.
function assignSlots(groups: Group[]): void {
  const top = groups.slice(0, 7).map(g => g.key)
  for (const k of [...slots.keys()]) if (!top.includes(k)) slots.delete(k)
  const used = new Set(slots.values())
  for (const k of top) if (!slots.has(k)) { let i = 0; while (used.has(i)) i++; slots.set(k, i); used.add(i) }
}
const colorOf = (g: Group): string => { const i = slots.get(g.key); return i === undefined ? GRAY : (PALETTE[i] ?? GRAY) }

// Each shown app keeps its seat (its place on the ring or across the lamp) while it stays shown.
function assignSeats(top: Group[], n: number): void {
  if (n !== seatCount) { seatCount = n; seats.clear() }
  const keys = new Set(top.map(g => g.key))
  for (const k of [...seats.keys()]) if (!keys.has(k)) seats.delete(k)
  const used = new Set(seats.values())
  for (const g of top) if (!seats.has(g.key)) { let i = 0; while (used.has(i)) i++; seats.set(g.key, i); used.add(i) }
}

// The drawing in the flow holds the room and must never be swapped (the desktop reloads it, and blinks);
// newer drawings are laid over it. Its text differs from the layer it copies, or the desktop shows only one.
const REST_MARK = '<desc>rest</desc>'
// It sits under the layers, so it needn't animate.
const restOf = (layer: Layer): Layer => ({ ...layer, svg: still(layer.svg).replace(/<\/svg>$/, `${REST_MARK}</svg>`) })

let lastBuiltAt = 0
function streaks(groups: Group[], now: number): void {
  // Real seconds since the last reading: they come every 2, 4 or 10 seconds
  const secs = lastBuiltAt > 0 ? Math.min(30, (now - lastBuiltAt) / 1000) : TICK_MS / 1000
  lastBuiltAt = now
  const keys = new Set(groups.map(g => g.key))
  for (const g of groups) {
    cpuHot.set(g.key, g.cpu > 3 ? (cpuHot.get(g.key) ?? 0) + secs : 0)
    ioHot.set(g.key, g.io > 2 ? (ioHot.get(g.key) ?? 0) + secs : 0)
  }
  for (const m of [cpuHot, ioHot]) for (const k of [...m.keys()]) if (!keys.has(k)) m.delete(k)
}

// Shows above 50% (6-second average), hides below 40%, so it doesn't flicker at the line.
function hysteresis(s: Stats): void {
  const push = (arr: number[], v: number): number => { arr.push(v); if (arr.length > 3) arr.shift(); return arr.reduce((a, b) => a + b, 0) / arr.length }
  const c = push(recent.cpu, s.cpu)
  recent.cpuOn = recent.cpuOn ? c >= 40 : c > 50
  const da = diskActive(s)
  if (da === null) { recent.diskOn = false; return }
  const d = push(recent.disk, da)
  recent.diskOn = recent.diskOn ? d >= 40 : d > 50
}

// Whether anyone can see the drawing: the pane is the tab in front, placed, and not minimized to a widget.
async function paneVisible($: Host): Promise<boolean> {
  if (placement === 'widget') return false
  try {
    const me = (await $.ui.panes()).find(p => p.id === PANE)
    return me === undefined || (me.isShown && me.isPlaced)
  } catch { return true }
}

// `draw` false: keep the numbers, the "why", the leak watch and the alert current, but make no new drawing.
async function build($: Host, s: Stats, draw = true): Promise<void> {
  const prefs = await read($, prefsAtom)
  const calm = await read($, calmAtom)
  const groups = groupApps(s, true)
  assignSlots(groups)
  const now = Date.now()
  streaks(groups, now)
  hysteresis(s)
  track(tracker, groups, now)
  await maybeAlert($, s, groups, now)
  const W = Math.max(320, Math.round(paneColumns * PX_PER_COLUMN))
  const n = W < 700 ? 8 : 12
  const top = groups.slice(0, n)
  assignSeats(top, n)
  const items: Item[] = top.map(g => ({
    key: g.key, name: label(g), color: colorOf(g), seat: seats.get(g.key) ?? 0, mem: g.mem, cpu: g.cpu, io: g.io, n: g.n,
    tip: tipOf(g),
  }))
  const used = inUse(s)
  const totals = { cpu: s.cpu, memPct: (used / s.total) * 100, used, total: s.total, io: totalIO(s) }
  let rest = frame.rest
  let layers = frame.layers
  if (draw) {
    if (sceneView !== prefs.view) prevScene = new Map()
    const out = prefs.view === 'orb' ? orbit(items, W, prevScene, seatCount, totals) : prefs.view === 'blox' ? desk(items, W, prevScene, totals) : lava(items, W, prevScene, seatCount)
    prevScene = out.next
    const svg = calm ? still(out.svg) : out.svg
    if (svg.length <= SVG_LIMIT) {
      const layer: Layer = { id: Date.now(), svg, aspect: out.aspect }
      if (rest === null || sceneView !== prefs.view || Math.abs(rest.aspect - out.aspect) > 1e-6) { rest = restOf(layer); layers = [] }
      else layers = [...layers, layer].slice(calm ? -1 : -LAYERS)
    }
    sceneView = prefs.view
  }
  const da = diskActive(s)
  const sections: Section[] = [memorySection(s, groups, colorOf)]
  const free = actionsSection(s, groups, tracker)
  if (free !== null) sections.push(free)
  if (recent.cpuOn || prefs.pinCpu) sections.push(cpuSection(s, groups, colorOf, cpuHot, recent.cpuOn ? 'OVER 50%' : 'PINNED'))
  if ((recent.diskOn || prefs.pinDisk) && da !== null) sections.push(diskSection(s, groups, colorOf, ioHot, recent.diskOn ? 'OVER 50%' : 'PINNED'))
  const memPct = Math.round(totals.memPct)
  frame = {
    view: prefs.view, rest, layers, sections, note: null,
    head: {
      mem: `${memPct}% · ${(used / 1024).toFixed(1)} of ${(s.total / 1024).toFixed(1)} GB`, memHot: memPct >= 80,
      cpu: `${Math.round(s.cpu)}%`, cpuHot: recent.cpuOn,
      disk: da === null ? `${fmtIO(totals.io)}` : `${Math.round(da)}% busy`, diskHot: recent.diskOn,
      live: `${s.host} · ${s.procs.length} processes${s.admin ? ' · admin' : ''}`,
    },
    glance: `MEM ${memPct}% · CPU ${Math.round(s.cpu)}% · DISK ${da === null ? '–' : `${Math.round(da)}%`} · top: ${groups[0] !== undefined ? label(groups[0]) : '–'}`,
  }
  await update($, frameAtom, () => frame)
  await showStatus($, s, groups)
}

// Runs this plugin's launcher with the given arguments, in PowerShell 7 if it's there, else Windows PowerShell.
async function launcher($: Host, args: string[]): Promise<boolean> {
  const env = (await $.process.hookEnv()) as Record<string, string | undefined>
  const root = env.CLAUDE_PLUGIN_ROOT
  if (root === undefined) return false
  const script = `${root}/skills/system-alloc-explain/scripts/start.ps1`
  for (const shell of ['pwsh', 'powershell']) {
    try {
      const r = await $.process.run([shell, '-NoProfile', '-File', script, ...args], { timeoutMs: 45000 })
      if (r.exitCode === 0) return true
    } catch { /* try the next shell */ }
  }
  return false
}

// The collector lives in this plugin; start it in the background if it isn't answering.
async function ensureCollector($: Host): Promise<void> {
  const now = Date.now()
  if (now - lastStartTry < 30000) return
  lastStartTry = now
  try { await launcher($, ['-NoOpen']) } catch { /* the pane says it is waiting */ }
}

async function tick($: Host): Promise<void> {
  if (busy) return
  busy = true
  try {
    // Read less often when calm (every 4 s) or when nobody can see the pane (every 10 s)
    ticks++
    const visible = await paneVisible($)
    const every = !visible ? HIDDEN_EVERY : (await read($, calmAtom)) ? CALM_EVERY : 1
    if (last !== null && ticks % every !== 0 && !readNow) return
    readNow = false
    let s: Stats | null = null
    try {
      const r = await $.http.fetch(STATS_URL)
      if (r.ok) s = JSON.parse(r.text) as Stats
    } catch { s = null }
    if (s === null) {
      frame = { ...frame, note: 'Waiting for the collector. Starting it now (this takes a few seconds)…' }
      await update($, frameAtom, () => frame)
      await ensureCollector($)
      return
    }
    last = s
    await build($, s, visible)
  } finally {
    busy = false
  }
}

function start($: Host): void {
  if (timer !== null) return
  timer = $.clock.every(TICK_MS, () => { void tick($) })
  void tick($)
}
function stop(): void {
  timer?.cancel()
  timer = null
}

// Calm: still drawings, a reading every 4 seconds. A fresh base drawing so nothing animated stays on screen.
async function setCalm($: Host, calm: boolean): Promise<void> {
  await update($, calmAtom, () => calm)
  frame = { ...frame, rest: null, layers: [] }
  if (last !== null) await build($, last)
}

async function setView($: Host, view: View): Promise<void> {
  await update($, prefsAtom, p => ({ ...p, view }))
  if (last !== null) await build($, last)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'System Allocation: memory, CPU and disk by app, in a pane (blob, orb = Orbit, or blox)',
      argumentHint: 'blob | orb | blox | calm | animate | status on | status off | window | close',
    })
    const prefs = await read($, prefsAtom)
    if (prefs.open) {
      await $.ui.open({ id: PANE, title: TITLE })
      start($)
    }
    if (statusTimer === null) {
      statusTimer = $.clock.every(STATUS_MS, () => { void statusTick($) })
      void statusTick($)
    }
    return next(e)
  })

  // Before a heavy command, while memory is high: a toast now, and a note for Claude with the result
  on('tool.call', async ($, e, next) => {
    const cmd = 'command' in e && typeof e.command === 'string' ? e.command : ''
    const heavy = cmd !== '' && (e.tool === 'Bash' || e.tool === 'PowerShell') ? HEAVY.find(([re]) => re.test(cmd)) : undefined
    if (heavy === undefined) return next(e)
    const now = Date.now()
    if (now - (lastHeavyWarn.get(heavy[1]) ?? 0) < HEAVY_GAP_MS) return next(e)
    const s = await fetchStats($)
    if (s === null || (inUse(s) / s.total) * 100 < HEAVY_AT) return next(e)
    lastHeavyWarn.set(heavy[1], now)
    const groups = groupApps(s, true)
    const pct = Math.round((inUse(s) / s.total) * 100)
    const best = actions(s, groups, tracker)[0]
    const win = best !== undefined ? `${best.title.charAt(0).toLowerCase()}${best.title.slice(1)} frees ${best.upTo ? 'up to ' : 'about '}${fmtMB(best.mb)}${best.cmd !== null ? ` (${best.cmd})` : ''}` : ''
    $.ui.toast(`Memory is at ${pct}% and ${heavy[1]} is starting.${win !== '' ? ` To make room: ${win}.` : ''}`, { timeoutMs: 10000 })
    const note = `System Allocation: memory was at ${pct}% (${fmtMB(inUse(s))} of ${fmtMB(s.total)}) when ${heavy[1]} started. `
      + `Biggest: ${groups.slice(0, 3).map(g => `${label(g)} ${fmtMB(g.mem)}`).join(', ')}.`
      + (win !== '' ? ` Quickest win: ${win}.` : '')
      + ' If this was slow or failed with out-of-memory errors, tell the user and suggest freeing memory; never close apps or stop processes yourself without asking.'
    const r = await next(e)
    // The command has run: from here on, nothing may stop its result reaching Claude
    try { return r.deny !== undefined ? r : { ...r, context: [...(r.context ?? []), note] } } catch { return r }
  }).catch(($, e, next) => next(e))   // next(e) after the tool ran hands back that same result; it never runs twice

  on('command.run', { command: COMMAND }, async ($, e) => {
    const a = e.args.trim().toLowerCase()
    if (a === 'close' || a === 'off') {
      await $.ui.close({ id: PANE })
      stop()
      await update($, prefsAtom, p => ({ ...p, open: false }))
      return { text: 'System Allocation closed. The collector keeps running in the background.' }
    }
    if (a === 'status on' || a === 'status off' || a === 'status') {
      const show = a !== 'status off'
      await update($, statusAtom, () => show)
      await showStatus($, show ? await fetchStats($) : null)
      return { text: show ?'System Allocation shows memory in the status line while its collector runs.' : 'System Allocation no longer shows memory in the status line.' }
    }
    if (a === 'calm' || a === 'animate' || a === 'calm off') {
      const calm = a === 'calm'
      await setCalm($, calm)
      return { text: calm ? 'System Allocation is calm: still drawings, updated every 4 seconds.' : 'System Allocation animates again.' }
    }
    if (a.startsWith('window')) {
      const v = parseView(a.slice(6).trim()) ?? (await read($, prefsAtom)).view
      const ok = await launcher($, ['-View', v])
      return { text: ok ? `Opened System Allocation (${VIEWS[v]}) in its own window.` : "Couldn't open the window: PowerShell didn't start the launcher." }
    }
    const view = a === '' ? 'blob' : parseView(a)
    if (view === null) return { text: `Unknown view "${a}". Use blob, orb or blox, or calm, animate, status on, status off, window or close.` }
    const before = await read($, prefsAtom)
    await update($, prefsAtom, p => ({ ...p, view, open: true }))
    if (before.view !== view && last !== null) await build($, last)
    const opened = await $.ui.open({ id: PANE, title: TITLE })
    start($)
    return { text: opened.isPlaced ? `System Allocation: ${VIEWS[view]}.` : `System Allocation is waiting for room to open (${opened.reason}).` }
  }).catch(() => ({ text: 'System Allocation hit an error opening the pane. Try the command again.' }))

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) {
      stop()
      await update($, prefsAtom, p => ({ ...p, open: false }))
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const fr = await read($, frameAtom)
    const prefs = await read($, prefsAtom)
    const calm = await read($, calmAtom)
    paneColumns = e.props.bodyColumns
    // Back from a widget: draw now rather than at the next slow reading
    const wasWidget = placement === 'widget'
    placement = e.props.placement === 'widget' ? 'widget' : e.props.placement === 'inline' ? 'inline' : 'dock'
    if (wasWidget && placement !== 'widget') { readNow = true; void tick($) }
    const barCols = Math.max(10, e.props.bodyColumns - 2)
    const barText = (segs: BarSeg[]) => {
      let usedCols = 0
      return segs.map((sg, i) => {
        const cells = i === segs.length - 1 ? Math.max(0, barCols - usedCols) : Math.round(sg.share * barCols)
        usedCols += cells
        return { color: sg.color, text: '█'.repeat(Math.max(0, cells)) }
      })
    }

    if (e.surface === 'terminal') {
      const { Box, Text } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          <Text bold>System Allocation{fr.head !== null ? `  ·  MEM ${fr.head.mem}  ·  CPU ${fr.head.cpu}  ·  DISK ${fr.head.disk}` : ''}</Text>
          {fr.note !== null && <Text dimColor>{fr.note}</Text>}
          <Text dimColor>The animated views need the desktop app. Here: the breakdown, and /{COMMAND} window opens the full view.</Text>
          {fr.sections.map(sec => (
            <Box flexDirection="column" marginTop={1}>
              <Text bold>{sec.title}{sec.badge !== null ? `  [${sec.badge}]` : ''}</Text>
              <Text>{barText(sec.bar).map(b => <Text color={b.color}>{b.text}</Text>)}</Text>
              {sec.bar.filter(b => b.share > 0.01).map(b => <Text><Text color={b.color}>■ </Text>{b.name}  <Text dimColor>{b.value}</Text></Text>)}
              {sec.lines.map(l => <Text><Text color={TAG_COLOR[l.tag]} bold>{l.tag} </Text>{l.text}</Text>)}
            </Box>
          ))}
        </Box>
      )
    }

    const { Box, Text, Button, Svg } = $.ui.resolve(e)
    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column">
          <Text weight="semibold">{fr.glance}</Text>
        </Box>
      )
    }
    const width = Math.max(200, Math.round(e.props.bodyColumns * PX_PER_COLUMN))
    const hd = fr.head
    const alt = `System Allocation, ${VIEWS[fr.view]} view: apps sized by memory, with CPU and disk activity`
    return (
      <Box flexDirection="column">
        <Box flexDirection="row">
          <Text size="heading" weight="bold">System Allocation  </Text>
          {hd !== null && (
            <Text tabular>
              <Text dimColor>MEM </Text><Text color={hd.memHot ? '#fcd34d' : undefined} weight="semibold">{hd.mem}</Text>
              <Text dimColor>   CPU </Text><Text color={hd.cpuHot ? '#e8a33d' : undefined} weight="semibold">{hd.cpu}</Text>
              <Text dimColor>   DISK </Text><Text color={hd.diskHot ? '#e8a33d' : undefined} weight="semibold">{hd.disk}</Text>
            </Text>
          )}
        </Box>
        {hd !== null && <Text dimColor size="caption">{hd.live}</Text>}
        <Box flexDirection="row" marginTop={1}>
          {(['blob', 'orb', 'blox'] as View[]).map((v, i) => (
            <Button key={`view-${v}`} label={VIEWS[v]} hotkey={String(i + 1)} dimColor={prefs.view !== v} onPress={() => setView($, v)} />
          ))}
          <Text>  </Text>
          <Button key="pin-cpu" label={prefs.pinCpu ? 'Hide CPU why' : 'Why CPU?'} hotkey="c" dimColor={!prefs.pinCpu} onPress={async () => { await update($, prefsAtom, p => ({ ...p, pinCpu: !p.pinCpu })); if (last !== null) await build($, last) }} />
          <Button key="pin-disk" label={prefs.pinDisk ? 'Hide disk why' : 'Why disk?'} hotkey="d" dimColor={!prefs.pinDisk} onPress={async () => { await update($, prefsAtom, p => ({ ...p, pinDisk: !p.pinDisk })); if (last !== null) await build($, last) }} />
          <Button key="calm" label={calm ? 'Animate' : 'Calm'} hotkey="m" dimColor={!calm} onPress={() => setCalm($, !calm)} />
          <Button key="window" label="Open window" hotkey="w" dimColor onPress={async () => { await launcher($, ['-View', prefs.view]) }} />
        </Box>
        {fr.note !== null && <Text dimColor>{fr.note}</Text>}
        {fr.rest !== null && (
          <Box marginTop={1}>
            <Box key={`rest-${fr.rest.id}`}>
              <Svg source={fr.rest.svg} width={width} height={Math.round(width * fr.rest.aspect)} alt={alt} isInteractive />
            </Box>
            {fr.layers.map(layer => (
              <Box key={`layer-${layer.id}`} position="absolute" top={0} left={0}>
                <Svg source={layer.svg} width={width} height={Math.round(width * layer.aspect)} alt={alt} isInteractive />
              </Box>
            ))}
          </Box>
        )}
        {fr.sections.map((sec, si) => (
          <Box key={`sec-${si}`} flexDirection="column" marginTop={1}>
            <Text weight="semibold">{sec.title}{sec.badge !== null ? <Text color="#e8a33d">{`  ${sec.badge}`}</Text> : ''}</Text>
            <Text dimColor size="caption">{sec.sub}</Text>
            <Text>{barText(sec.bar).map(b => <Text color={b.color}>{b.text}</Text>)}</Text>
            <Text size="caption">{sec.bar.filter(b => b.share > 0.01).map(b => <Text><Text color={b.color}>■ </Text>{`${b.name} `}<Text dimColor>{`${b.value}   `}</Text></Text>)}</Text>
            {sec.lines.map(l => <Text><Text color={TAG_COLOR[l.tag]} weight="semibold">{`${l.tag} `}</Text>{l.text}</Text>)}
          </Box>
        ))}
      </Box>
    )
  })
}
