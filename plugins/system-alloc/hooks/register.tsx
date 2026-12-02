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
const LAYERS = 3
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

// The module's own memory: it starts over on a reload, which only costs one redraw.
let timer: { cancel: () => void } | null = null
let busy = false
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
const restOf = (layer: Layer): Layer => ({ ...layer, svg: layer.svg.replace(/<\/svg>$/, `${REST_MARK}</svg>`) })

function streaks(groups: Group[]): void {
  const secs = TICK_MS / 1000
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

async function build($: Host, s: Stats): Promise<void> {
  const prefs = await read($, prefsAtom)
  const groups = groupApps(s, true)
  assignSlots(groups)
  streaks(groups)
  hysteresis(s)
  const now = Date.now()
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
  if (sceneView !== prefs.view) prevScene = new Map()
  const out = prefs.view === 'orb' ? orbit(items, W, prevScene, seatCount, totals) : prefs.view === 'blox' ? desk(items, W, prevScene, totals) : lava(items, W, prevScene, seatCount)
  prevScene = out.next
  let rest = frame.rest
  let layers = frame.layers
  if (out.svg.length <= SVG_LIMIT) {
    const layer: Layer = { id: Date.now(), svg: out.svg, aspect: out.aspect }
    if (rest === null || sceneView !== prefs.view || Math.abs(rest.aspect - out.aspect) > 1e-6) { rest = restOf(layer); layers = [] }
    else layers = [...layers, layer].slice(-LAYERS)
  }
  sceneView = prefs.view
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
    await build($, s)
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

async function setView($: Host, view: View): Promise<void> {
  await update($, prefsAtom, p => ({ ...p, view }))
  if (last !== null) await build($, last)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'System Allocation: memory, CPU and disk by app, in a pane (blob, orb = Orbit, or blox)',
      argumentHint: 'blob | orb | blox | window | close',
    })
    const prefs = await read($, prefsAtom)
    if (prefs.open) {
      await $.ui.open({ id: PANE, title: TITLE })
      start($)
    }
    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const a = e.args.trim().toLowerCase()
    if (a === 'close' || a === 'off') {
      await $.ui.close({ id: PANE })
      stop()
      await update($, prefsAtom, p => ({ ...p, open: false }))
      return { text: 'System Allocation closed. The collector keeps running in the background.' }
    }
    if (a.startsWith('window')) {
      const v = parseView(a.slice(6).trim()) ?? (await read($, prefsAtom)).view
      const ok = await launcher($, ['-View', v])
      return { text: ok ? `Opened System Allocation (${VIEWS[v]}) in its own window.` : "Couldn't open the window: PowerShell didn't start the launcher." }
    }
    const view = a === '' ? 'blob' : parseView(a)
    if (view === null) return { text: `Unknown view "${a}". Use blob, orb or blox, or window, or close.` }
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
    paneColumns = e.props.bodyColumns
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
