// The three views, drawn as SVG with SMIL animation for the desktop pane.
// Each drawing starts from where the previous one ended (`prev`) and eases to the new values,
// so the motion runs on across redraws; looping animations (bobbing, pulses, meter jitter) fill the gaps.

export type Item = { key: string; name: string; color: string; seat: number; mem: number; cpu: number; io: number; n: number; tip: string }
export type Prev = Map<string, Record<string, number>>
export type SceneOut = { svg: string; aspect: number; next: Prev }
export type Totals = { cpu: number; memPct: number; used: number; total: number; io: number }

const INK = '#f3e8da'
const INK2 = '#cdbba6'
const MUTED = '#9d8d7b'
const HOT = '#fcd34d'
const DUR = 1.6
const FONT = "'Segoe UI', system-ui, sans-serif"
const MONO = "Consolas, 'Cascadia Mono', monospace"

const f = (v: number): string => (Math.round(v * 10) / 10).toString()
const clamp = (v: number, a = 0, b = 1): number => Math.max(a, Math.min(b, v))
const esc = (s: string): string => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)
const rgb = (h: string): number[] => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const mix = (h: string, k: number, to: number): string => `rgb(${rgb(h).map(c => Math.round(c + (to - c) * k)).join(',')})`
const light = (h: string, k: number): string => mix(h, k, 255)
const dark = (h: string, k: number): string => mix(h, k, 0)
const cut = (s: string, chars: number): string => (s.length <= chars ? s : `${s.slice(0, Math.max(1, chars - 1))}…`)
const ease = `calcMode="spline" keyTimes="0;1" keySplines=".4 0 .2 1"`
const move = (attr: string, from: number, to: number): string =>
  Math.abs(from - to) < 0.05 ? '' : `<animate attributeName="${attr}" from="${f(from)}" to="${f(to)}" dur="${DUR}s" fill="freeze" ${ease}/>`
const slide = (x0: number, y0: number, x1: number, y1: number): string =>
  Math.hypot(x0 - x1, y0 - y1) < 0.05 ? '' : `<animateTransform attributeName="transform" type="translate" from="${f(x0)} ${f(y0)}" to="${f(x1)} ${f(y1)}" dur="${DUR}s" fill="freeze" ${ease}/>`
export const sceneHeight = (W: number): number => Math.round(clamp(W * 0.58, 240, 460))
const label = (x: number, y: number, size: number, fill: string, text: string, weight = 600, family = FONT): string =>
  `<text x="${f(x)}" y="${f(y)}" text-anchor="middle" font-family="${family}" font-size="${f(size)}" font-weight="${weight}" fill="${fill}" stroke="#000" stroke-opacity=".45" stroke-width="3" paint-order="stroke">${esc(text)}</text>`
const fmtMB = (mb: number): string => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`)
const fmtCpu = (v: number): string => (v < 10 ? `${v.toFixed(1)}%` : `${Math.round(v)}%`)
const gradients = (items: Item[]): string =>
  items.map((it, i) => `<radialGradient id="g${i}" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="${light(it.color, 0.55)}"/><stop offset=".6" stop-color="${it.color}"/><stop offset="1" stop-color="${dark(it.color, 0.35)}"/></radialGradient>`).join('')
const wrap = (W: number, H: number, defs: string, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs>${defs}<filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7"/></filter></defs>${body}</svg>`

/* ---------- Blob: size is memory, height is CPU, sparks are I/O ---------- */
export function lava(items: Item[], W: number, prev: Prev, seats: number): SceneOut {
  const H = sceneHeight(W)
  const yAt = (c: number): number => H - 34 - Math.sqrt(clamp(c / 25)) * (H - 74)
  const sumMem = items.reduce((a, it) => a + Math.max(1, it.mem), 0) || 1
  const S = Math.sqrt((0.26 * W * H) / (Math.PI * sumMem))
  const pos = items.map(it => {
    const r = clamp(S * Math.sqrt(Math.max(1, it.mem)), 10, Math.min(W, H) * 0.2)
    return { it, r, x: ((it.seat + 0.5) / seats) * W, y: yAt(it.cpu) }
  })
  for (let k = 0; k < 40; k++) {
    for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
      const a = pos[i]!, b = pos[j]!
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 0.01, min = a.r + b.r + 6
      if (d < min) { const o = (min - d) / 2, nx = dx / d, ny = dy / d; a.x -= nx * o * 0.8; b.x += nx * o * 0.8; a.y -= ny * o * 0.3; b.y += ny * o * 0.3 }
    }
    for (const p of pos) { p.x = clamp(p.x, p.r + 8, W - p.r - 8); p.y = clamp(p.y, p.r + 8, H - p.r - 8) }
  }
  const next: Prev = new Map()
  let body = `<rect width="${W}" height="${H}" fill="url(#bg)"/><ellipse cx="${W / 2}" cy="${H + 20}" rx="${f(W * 0.6)}" ry="${f(H * 0.45)}" fill="url(#heat)"/>`
  for (const c of [0, 1, 5, 25]) {
    const y = yAt(c)
    body += `<line x1="8" x2="${W - 8}" y1="${f(y)}" y2="${f(y)}" stroke="${INK}" stroke-opacity=".12" stroke-dasharray="2 6"/><text x="10" y="${f(y - 5)}" font-family="${MONO}" font-size="9.5" fill="${MUTED}">${c === 25 ? '25%+ CPU' : `${c}%`}</text>`
  }
  pos.sort((a, b) => b.r - a.r).forEach(p => {
    const i = items.indexOf(p.it)
    const old = prev.get(p.it.key)
    const was = { x: old?.x ?? p.x, y: old?.y ?? H + p.r, r: old?.r ?? 0 }
    next.set(p.it.key, { x: p.x, y: p.y, r: p.r })
    const cpu = p.it.cpu
    const bob = 3 + Math.min(6, cpu * 0.3)
    const bobDur = Math.max(1.6, 5 - cpu * 0.15)
    const wob = Math.max(1.2, 4 - cpu * 0.12)
    let sparks = ''
    // Any I/O at all gets at least two sparks, so a quiet-but-busy app still shows it
    const n = p.it.io > 0.01 ? Math.min(10, Math.max(2, Math.ceil(Math.sqrt(p.it.io) * 3.5))) : 0
    for (let j = 0; j < n; j++) {
      const a = (j / n) * Math.PI * 2 + i
      const fx = Math.cos(a) * p.r, fy = Math.sin(a) * p.r, tx = Math.cos(a) * (p.r + 42), ty = Math.sin(a) * (p.r + 42) - 12
      const begin = f((j * 1.3) / n)
      const anim = `<animateMotion path="M${f(fx)} ${f(fy)} L${f(tx)} ${f(ty)}" dur="1.3s" begin="${begin}s" repeatCount="indefinite"/><animate attributeName="opacity" values="0;1;0" keyTimes="0;.2;1" dur="1.3s" begin="${begin}s" repeatCount="indefinite"/>`
      // A soft halo plus a bright, nearly white core
      sparks += `<g opacity="0">${anim}<circle r="6" fill="${light(p.it.color, 0.4)}" opacity=".35"/><circle r="2.8" fill="${light(p.it.color, 0.85)}"/></g>`
    }
    const chars = Math.max(3, Math.floor((p.r * 2) / 6.8))
    const nameSize = clamp(p.r * 0.36, 10, 14)
    body += `<g transform="translate(${f(p.x)} ${f(p.y)})">${slide(was.x, was.y, p.x, p.y)}<title>${esc(p.it.tip)}</title>`
      + `<g><animateTransform attributeName="transform" type="translate" values="0 0;0 ${f(-bob)};0 0" dur="${f(bobDur)}s" repeatCount="indefinite"/>`
      + `<circle r="${f(p.r)}" fill="${p.it.color}" opacity=".35" filter="url(#glow)">${move('r', was.r, p.r)}</circle>`
      + `<g><animateTransform attributeName="transform" type="scale" values="1 1;1.035 .965;.97 1.03;1 1" dur="${f(wob)}s" repeatCount="indefinite"/><circle r="${f(p.r)}" fill="url(#g${i})">${move('r', was.r, p.r)}</circle></g>`
      + sparks
      + label(0, p.r > 30 ? -2 : 4, nameSize, INK, cut(p.it.name, chars))
      + (p.r > 30 ? label(0, 12, 10.5, INK, fmtMB(p.it.mem), 400, MONO) : '')
      + (p.r > 44 ? label(0, 25, 10, INK2, `${fmtCpu(cpu)} · ${p.it.n}p`, 400, MONO) : '')
      + `</g></g>`
  })
  const defs = gradients(items)
    + `<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#231f1d"/><stop offset="1" stop-color="#3a2a20"/></linearGradient>`
    + `<radialGradient id="heat"><stop offset="0" stop-color="${HOT}" stop-opacity=".18"/><stop offset="1" stop-color="${HOT}" stop-opacity="0"/></radialGradient>`
  return { svg: wrap(W, H, defs, body), aspect: H / W, next }
}

/* ---------- Orbit: the session-viz floor, the PC as the hub ---------- */
export function orbit(items: Item[], W: number, prev: Prev, seats: number, t: Totals): SceneOut {
  const H = sceneHeight(W)
  const k = clamp(W / 620, 0.62, 1.15)
  const cx = W / 2, cy = H * 0.53
  const rx = Math.min(W * 0.39, H * 1.05, 420), ry = Math.min(rx * 0.42, H * 0.3)
  const hx = cx, hy = cy - 8 * k, hr = 26 * k
  const maxMem = Math.max(1, ...items.map(it => it.mem))
  const next: Prev = new Map()
  const nodes = items.map(it => {
    const a = -Math.PI / 2 + ((it.seat + 0.5) * Math.PI * 2) / seats
    const sc = (0.82 + ((Math.sin(a) + 1) / 2) * 0.3) * k
    return { it, x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry, sc, r: (6 + Math.sqrt(it.mem / maxMem) * 24) * sc }
  })
  let body = `<rect width="${W}" height="${H}" fill="#242120"/><ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx * 1.3)}" ry="${f(ry * 1.3)}" fill="url(#floor)"/>`
  for (const s of [0.34, 0.67, 1]) body += `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx * s)}" ry="${f(ry * s)}" fill="none" stroke="#a8896b" stroke-opacity="${s < 1 ? 0.22 : 0.5}"${s < 1 ? ' stroke-dasharray="3 6"' : ''}/>`
  for (const nd of nodes) body += `<line x1="${f(hx)}" y1="${f(hy)}" x2="${f(nd.x)}" y2="${f(nd.y)}" stroke="#a8896b" stroke-opacity=".42" stroke-width="1.2"/>`
  for (const nd of nodes) {
    const out = Math.min(6, Math.round(Math.sqrt(nd.it.cpu) * 1.6))
    const back = Math.min(6, Math.round(Math.sqrt(nd.it.io) * 1.6))
    const c = nd.it.color
    for (let j = 0; j < out; j++) {
      const b = f((j * 1.6) / out)
      body += `<g><animateMotion path="M${f(hx)} ${f(hy)} L${f(nd.x)} ${f(nd.y)}" dur="1.6s" begin="${b}s" repeatCount="indefinite"/><circle r="${f(6 * k)}" fill="${light(c, 0.35)}" opacity=".22"/><circle r="${f(2.3 * k)}" fill="${light(c, 0.55)}"/></g>`
    }
    for (let j = 0; j < back; j++) {
      const b = f((j * 1.6) / back)
      body += `<rect x="-4" y="-1" width="8" height="2" rx="1" fill="${light(c, 0.75)}"><animateMotion path="M${f(nd.x)} ${f(nd.y)} L${f(hx)} ${f(hy)}" dur="1.6s" begin="${b}s" rotate="auto" repeatCount="indefinite"/></rect>`
    }
  }
  body += `<ellipse cx="${f(hx)}" cy="${f(hy + hr * 0.95)}" rx="${f(hr * 1.15)}" ry="${f(hr * 0.32)}" fill="#000" opacity=".35"/>`
    + `<circle cx="${f(hx)}" cy="${f(hy)}" r="${f(hr * 1.2)}" fill="${HOT}" opacity="${f(0.2 + t.cpu / 250)}" filter="url(#glow)"/>`
    + `<circle cx="${f(hx)}" cy="${f(hy)}" r="${f(hr)}" fill="url(#hub)"><title>This PC: memory ${fmtMB(t.used)} of ${fmtMB(t.total)}, CPU ${fmtCpu(t.cpu)}</title></circle>`
    + `<text x="${f(hx)}" y="${f(hy - 1)}" text-anchor="middle" font-family="${MONO}" font-weight="700" font-size="${f(12 * k)}" fill="#1f1c1a">${Math.round(t.memPct)}%</text>`
    + `<text x="${f(hx)}" y="${f(hy + 11 * k)}" text-anchor="middle" font-family="${MONO}" font-size="${f(8.5 * k)}" fill="#1f1c1a">MEM</text>`
  for (const nd of nodes.slice().sort((a, b) => a.y - b.y)) {
    const i = items.indexOf(nd.it)
    const c = nd.it.color
    const old = prev.get(nd.it.key)
    const was = { r: old?.r ?? 0, arc: old?.arc ?? 0 }
    const ar = nd.r + 4 * nd.sc
    const circ = 2 * Math.PI * ar
    const arc = Math.sqrt(clamp(nd.it.cpu / 25)) * circ
    next.set(nd.it.key, { r: nd.r, arc })
    const fs = Math.max(0.9, k)
    const arcAnim = Math.abs((was.arc ?? 0) - arc) < 0.05 ? '' : `<animate attributeName="stroke-dasharray" from="${f(was.arc ?? 0)} ${f(circ)}" to="${f(arc)} ${f(circ)}" dur="${DUR}s" fill="freeze" ${ease}/>`
    body += `<g><title>${esc(nd.it.tip)}</title><ellipse cx="${f(nd.x)}" cy="${f(nd.y + nd.r * 0.95)}" rx="${f(nd.r * 1.1)}" ry="${f(nd.r * 0.32)}" fill="#000" opacity=".35"/>`
      + `<circle cx="${f(nd.x)}" cy="${f(nd.y)}" r="${f(nd.r)}" fill="${c}" opacity=".4" filter="url(#glow)">${move('r', was.r, nd.r)}</circle>`
      + `<circle cx="${f(nd.x)}" cy="${f(nd.y)}" r="${f(nd.r)}" fill="url(#g${i})">${move('r', was.r, nd.r)}</circle>`
      + `<circle cx="${f(nd.x)}" cy="${f(nd.y)}" r="${f(ar)}" fill="none" stroke="${INK}" stroke-opacity=".08" stroke-width="2.2"/>`
      + `<circle cx="${f(nd.x)}" cy="${f(nd.y)}" r="${f(ar)}" fill="none" stroke="${light(c, 0.35)}" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="${f(arc)} ${f(circ)}" transform="rotate(-90 ${f(nd.x)} ${f(nd.y)})">${arcAnim}</circle>`
      + label(nd.x, nd.y + nd.r + 17 * fs, 12 * fs, INK, cut(nd.it.name, 18))
      + label(nd.x, nd.y + nd.r + 30 * fs, 10 * fs, INK2, W > 560 ? `${fmtMB(nd.it.mem)} · ${fmtCpu(nd.it.cpu)}` : fmtMB(nd.it.mem), 400, MONO)
      + `</g>`
  }
  body += `<text x="12" y="20" font-family="${MONO}" font-size="11" fill="${INK2}">Σ CPU ${Math.round(t.cpu)}% · MEM ${(t.used / 1024).toFixed(1)} of ${(t.total / 1024).toFixed(1)} GB · I/O ${t.io.toFixed(1)} MB/s</text>`
  const defs = gradients(items)
    + `<radialGradient id="floor"><stop offset="0" stop-color="#4a3526" stop-opacity=".95"/><stop offset=".7" stop-color="#4a3526" stop-opacity=".32"/><stop offset="1" stop-color="#4a3526" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="hub" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#fdf4e3"/><stop offset="1" stop-color="#b89a76"/></radialGradient>`
  return { svg: wrap(W, H, defs, body), aspect: H / W, next }
}

/* ---------- Blox: a channel strip per app, plus Total ---------- */
export function desk(items: Item[], W: number, prev: Prev, t: Totals): SceneOut {
  const H = sceneHeight(W)
  type Col = { key: string; name: string; color: string; tip: string; lv: number[]; over: boolean[]; foot: string; total?: true }
  const lvl = (v: number, full: number, sq: boolean): number => (sq ? Math.sqrt(clamp(v / full)) : clamp(v / full))
  const cols: Col[] = items.map(it => ({
    key: it.key, name: it.name, color: it.color, tip: it.tip,
    lv: [lvl(it.cpu, 25, true), lvl(it.mem, 4096, true), lvl(it.io, 50, true)],
    over: [it.cpu > 25, it.mem > 4096, it.io > 50], foot: fmtMB(it.mem),
  }))
  cols.push({ key: '__total', name: 'Total', color: INK, tip: `This PC: CPU ${fmtCpu(t.cpu)}, memory ${fmtMB(t.used)} of ${fmtMB(t.total)}, I/O ${t.io.toFixed(1)} MB/s`,
    lv: [lvl(t.cpu, 100, false), lvl(t.used, t.total, false), lvl(t.io, 200, false)], over: [t.cpu > 95, t.memPct > 95, t.io > 200], foot: fmtMB(t.used), total: true })
  const pl = 10, top = 32, bot = 46, n = cols.length, sw = (W - pl * 2) / n, Hh = H - top - bot
  const segN = Math.max(14, Math.min(30, Math.floor(Hh / 9)))
  const sh = Hh / segN
  const base = top + Hh
  const next: Prev = new Map()
  let defs = `<pattern id="led" width="20" height="${f(sh)}" patternUnits="userSpaceOnUse" y="${f(top)}"><rect y="1" width="20" height="${f(Math.max(1, sh - 2))}" fill="#fff"/></pattern>`
    + `<mask id="leds" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect x="0" y="${f(top)}" width="${W}" height="${f(Hh)}" fill="url(#led)"/></mask>`
  let meters = ''
  let chrome = ''
  cols.forEach((c, i) => {
    const x0 = pl + i * sw + (c.total ? 6 : 0), inner = sw - (c.total ? 10 : 6), mw = (inner - 6) / 3
    defs += `<linearGradient id="lg${i}" gradientUnits="userSpaceOnUse" x1="0" y1="${f(base)}" x2="0" y2="${f(top)}"><stop offset="0" stop-color="${c.color}"/><stop offset="1" stop-color="${c.total ? c.color : light(c.color, 0.4)}"/></linearGradient>`
    const was = prev.get(c.key) ?? {}
    const now: Record<string, number> = {}
    chrome += `<g><title>${esc(c.tip)}</title><rect x="${f(x0)}" y="${f(top - 28)}" width="${f(inner + 1)}" height="${f(Hh + 36)}" rx="6" fill="${INK}" fill-opacity=".03"/>`
    c.lv.forEach((l, m) => {
      const mx = x0 + 2 + m * (mw + 1)
      const peak = Math.max(l, (was[`p${m}`] ?? 0) - 0.06)
      now[`l${m}`] = l
      now[`p${m}`] = peak
      const y0 = base - (was[`l${m}`] ?? 0) * Hh, y1 = base - l * Hh, j = Math.min(6, Hh * 0.04 + l * 4)
      const cid = `c${i}_${m}`
      defs += `<clipPath id="${cid}"><rect x="${f(mx)}" y="${f(y1)}" width="${f(mw)}" height="${f(Hh + 10)}">`
        + move('y', y0, y1)
        + (l > 0.02 ? `<animate attributeName="y" values="${f(y1)};${f(y1 + j)};${f(y1 - j * 0.4)};${f(y1)}" dur=".9s" begin="${DUR}s" repeatCount="indefinite"/>` : '')
        + `</rect></clipPath>`
      meters += `<rect x="${f(mx)}" y="${f(top)}" width="${f(mw)}" height="${f(Hh)}" fill="${c.color}" fill-opacity=".09"/>`
        + `<rect x="${f(mx)}" y="${f(top)}" width="${f(mw)}" height="${f(Hh)}" fill="url(#lg${i})" clip-path="url(#${cid})"/>`
      if (peak > 0.02) {
        const py0 = base - (was[`p${m}`] ?? 0) * Hh - 1, py1 = base - peak * Hh - 1
        chrome += `<rect x="${f(mx)}" y="${f(py1)}" width="${f(mw)}" height="2" fill="${light(c.color, 0.65)}">${move('y', py0, py1)}</rect>`
      }
      chrome += `<circle cx="${f(mx + mw / 2)}" cy="${f(top - 9)}" r="${f(Math.max(1.5, Math.min(3, mw / 3)))}" fill="${c.over[m] ? HOT : INK}" fill-opacity="${c.over[m] ? 1 : 0.1}"/>`
      if (sw > 40) chrome += `<text x="${f(mx + mw / 2)}" y="${f(top - 19)}" text-anchor="middle" font-family="${MONO}" font-size="9" fill="${MUTED}">${'CMD'[m]}</text>`
    })
    next.set(c.key, now)
    const chars = Math.max(3, Math.floor((inner - 6) / 6.2))
    chrome += `<rect x="${f(x0 + 1)}" y="${f(H - bot + 10)}" width="${f(inner - 1)}" height="19" rx="4" fill="#363230"/><rect x="${f(x0 + 1)}" y="${f(H - bot + 10)}" width="${f(inner - 1)}" height="2" fill="${c.color}"/>`
      + `<text x="${f(x0 + inner / 2)}" y="${f(H - bot + 24)}" text-anchor="middle" font-family="${FONT}" font-weight="600" font-size="11" fill="${INK}">${esc(cut(c.name, chars))}</text>`
      + `<text x="${f(x0 + inner / 2)}" y="${f(H - bot + 41)}" text-anchor="middle" font-family="${MONO}" font-size="10" fill="${INK2}">${esc(c.foot)}</text></g>`
  })
  const sx = pl + (n - 1) * sw + 1
  chrome += `<line x1="${f(sx)}" x2="${f(sx)}" y1="${f(top - 28)}" y2="${H - 8}" stroke="${INK}" stroke-opacity=".15"/>`
  return { svg: wrap(W, H, defs, `<rect width="${W}" height="${H}" fill="#242120"/><g mask="url(#leds)">${meters}</g>${chrome}`), aspect: H / W, next }
}
