import { expect, mock, test } from 'claude-code/testing'

// A made-up machine: three apps, one memory hog, busy CPU.
const STATS = {
  host: 'TEST-PC', admin: false, cores: 8, uptime: 5 * 86400, cpu: 72,
  installed: 16384, total: 16000, avail: 3000, commit: 18000, kpaged: 900, knonpaged: 1600,
  km: { pagedRes: 800, nonpaged: 1600, driverRes: 60, codeRes: 10, cacheRes: 500, modified: 100, hvRoot: 200 },
  vms: [{ name: 'cowork-vm-test', mb: 4096, deposited: 14 }],
  deep: { scanned: 3, skipped: 1 },
  cpux: { interrupt: 2, dpc: 1 },
  disk: { read: 40, write: 20, queue: 6, pagesIn: 25, pagesOut: 5, disks: [{ name: '0 C:', active: 64 }] },
  procs: [
    { pid: 4, ppid: 0, name: 'System', desc: null, mem: 1, ws: 2, commit: 1, shared: null, cpu: 3, io: 1, start: 1 },
    { pid: 10, ppid: 4, name: 'claude.exe', desc: 'Claude', mem: 2600, ws: 3000, commit: 2700, shared: 300, cpu: 30, io: 4, start: 1000 },
    { pid: 11, ppid: 10, name: 'claude.exe', desc: 'Claude', mem: 400, ws: 500, commit: 450, shared: 20, cpu: 5, io: 1, start: 2000, role: 'renderer' },
    { pid: 12, ppid: 10, name: 'claude.exe', desc: 'Claude', mem: 80, ws: 90, commit: 85, shared: 5, cpu: 1, io: 0, start: 2000, role: 'gpu' },
    { pid: 13, ppid: 10, name: 'claude.exe', desc: 'Claude', mem: 20, ws: 25, commit: 22, shared: 2, cpu: 0, io: 0, start: 2000, role: 'node service' },
    { pid: 14, ppid: 13, name: 'claude.exe', desc: 'Claude Code', mem: 210, ws: 230, commit: 220, shared: 8, cpu: 2, io: 0, start: 3000, role: 'claude code',
      cc: { from: 'app', model: 'claude-opus-5-5', session: '00000000-0000-0000-0000-000000000001', project: 'my-app', ver: '2.1.332' },
      agents: [{ type: 'Explore', desc: 'Find the auth code', model: 'claude-haiku-5-5', bg: false, depth: 1, since: 3500 }] },
    { pid: 15, ppid: 14, name: 'node.exe', desc: 'Node.js JavaScript Runtime', mem: 90, ws: 100, commit: 95, shared: 4, cpu: 0, io: 0, start: 3100, hint: '@modelcontextprotocol/server-filesystem' },
    { pid: 40, ppid: 4, name: 'emulator.exe', desc: null, mem: 30, ws: 35, commit: 30, shared: 1, cpu: 0, io: 0, start: 4000, hint: 'Pixel_9a' },
    { pid: 41, ppid: 40, name: 'qemu-system-x86_64.exe', desc: null, mem: 900, ws: 950, commit: 2200, shared: 10, cpu: 4, io: 0, start: 4000, hint: 'Pixel_9a', guest: 2048 },
    { pid: 50, ppid: 4, name: 'java.exe', desc: 'OpenJDK Platform binary', mem: 1100, ws: 1200, commit: 1300, shared: 20, cpu: 0, io: 0, start: 4500, hint: 'GradleDaemon' },
    { pid: 20, ppid: 4, name: 'Cursor.exe', desc: 'Cursor', mem: 1200, ws: 1400, commit: 1300, shared: 80, cpu: 2, io: 0.5, start: 1500 },
    { pid: 30, ppid: 4, name: 'MsMpEng.exe', desc: 'Antimalware Service Executable', mem: 300, ws: 350, commit: 320, shared: null, cpu: 25, io: 30, start: 500 },
  ],
}

const PANE = {
  plugin: 'system-alloc', component: 'Pane', requestId: 'system-alloc',
  props: { title: 'System Allocation', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

// The test's own `on` and a person's command run, typed loosely: only what the mod reads is filled in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TestOn = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (args: string): any => ({ command: 'system-alloc', args })

const engine = (on: TestOn, stats: unknown = STATS) => {
  on('command.register', () => ({ value: { command: 'system-alloc' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: JSON.stringify(stats) } }))
}
// The same machine with memory almost full: 95% in use
const FULL = { ...STATS, avail: 800 }
// What the plugin shows: toasts and its status line
const watch = (on: TestOn) => {
  const seen = { toasts: [] as string[], status: undefined as string | undefined }
  on('ui.toast', (_: unknown, e: { text: string }) => { seen.toasts.push(e.text); return { value: undefined } })
  on('ui.status', (_: unknown, e: { text?: string }) => { seen.status = e.text; return { value: undefined } })
  return seen
}

test('each view draws, with the memory, CPU and disk sections', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (const view of ['blob', 'orb', 'blox']) {
    await $.command.run(run(view))
    // Three readings: the CPU and disk sections wait for a 6-second average over 50%.
    await clock.advance(2000)
    await clock.advance(2000)
    await clock.advance(2000)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await ui.find({ type: 'Svg' })).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /Why is memory at 81%/ }))?.text).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /Why is CPU at 72%/ }))?.text).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /Why is the disk at 64%/ }))?.text).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /page file/ }))?.text).toBeTruthy()
    await ui.unmount()
  }
})

test('Claude is broken down into its parts, with each Claude Code session and its tools', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(run('blob'))
  await clock.advance(2000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const line = (await ui.find({ type: 'Text', text: /One Claude Code session uses/ }))?.text ?? ''
  expect(line).toContain('windows')
  expect(line).toContain('graphics')
  expect(line).toContain('my-app (Opus 5.5)')
  expect(line).toContain('with 1 tool process')
  expect(line).toContain('running a subagent: Explore "Find the auth code" (Haiku 5.5)')
  await ui.unmount()
})

test('developer tools are named, and "Free up memory" says what to close and how', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(run('blob'))
  await clock.advance(2000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /Free up memory/ }))?.text).toBeTruthy()
  // The action lines, not the bar's legend, which names the same actions
  const emu = (await ui.find({ type: 'Text', text: /Close the Android emulator \(Pixel_9a\): frees/ }))?.text ?? ''
  expect(emu).toContain('adb emu kill')
  expect(emu).toContain('up to')
  const gradle = (await ui.find({ type: 'Text', text: /Stop the Gradle daemon: frees/ }))?.text ?? ''
  expect(gradle).toContain('gradlew --stop')
  await ui.unmount()
})

test('the terminal gets the text breakdown', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run(run(''))
  await clock.advance(2000)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Why is memory at/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('calm mode is still: no looping animation in the drawing', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(run('blob'))
  await clock.advance(2000)
  const { text } = await $.command.run(run('calm'))
  expect(text).toContain('calm')
  await clock.advance(4000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const svg = (await ui.find({ type: 'Svg' })) as unknown as { props?: { source?: string } } | undefined
  expect(svg).toBeTruthy()
  expect(svg?.props?.source ?? '').not.toContain('repeatCount="indefinite"')
  await ui.unmount()
  expect((await $.command.run(run('animate'))).text).toContain('animates again')
})

test('a heavy command while memory is high: a toast now, and a note for Claude with the result', async ($, on) => {
  engine(on, FULL)
  const seen = watch(on)
  on('tool.call', () => ({ result: { stdout: 'BUILD SUCCESSFUL' } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const r = await $.tool.call({ tool: 'Bash', command: './gradlew assembleDebug' })
  expect(seen.toasts.some(t => t.includes('Memory is at 95%') && t.includes('a Gradle build'))).toBe(true)
  const note = (r.context ?? []).join('\n')
  expect(note).toContain('System Allocation: memory was at 95%')
  expect(note).toContain('adb emu kill')
  expect(note).toContain('never close apps or stop processes yourself without asking')
  // Not again for the same kind of command within 10 minutes
  await $.tool.call({ tool: 'Bash', command: './gradlew assembleDebug' })
  expect(seen.toasts.filter(t => t.includes('a Gradle build')).length).toBe(1)
})

test('below 85%, or for an ordinary command, nothing is said', async ($, on) => {
  engine(on)
  const seen = watch(on)
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const r = await $.tool.call({ tool: 'Bash', command: './gradlew assembleDebug' })
  expect(seen.toasts.length).toBe(0)
  expect(r.context ?? []).toEqual([])
  const r2 = await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(r2.context ?? []).toEqual([])
})

test('the status line shows memory and the top app, and can be turned off', async ($, on) => {
  engine(on, FULL)
  const seen = watch(on)
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(30000)
  expect(seen.status ?? '').toContain('MEM 95%')
  expect(seen.status ?? '').toContain('top: Claude')
  expect(seen.status ?? '').toContain('frees')
  await $.command.run(run('status off'))
  expect(seen.status).toBe(undefined)
})

test('an unknown view says which ones there are', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const { text } = await $.command.run(run('nope'))
  expect(text).toContain('orb')
})
