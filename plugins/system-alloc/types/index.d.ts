export type View = 'blob' | 'orb' | 'blox'
/** One drawing of the current view; `aspect` is height over width. */
export type Layer = { id: number; svg: string; aspect: number }
export type Line = { tag: 'WHY' | 'INFO' | 'TIDY'; text: string }
export type BarSeg = { name: string; value: string; share: number; color: string }
/** A "Why is it at N%?" section: a bar of shares and plain-English findings. */
export type Section = { title: string; sub: string; badge: string | null; bar: BarSeg[]; lines: Line[] }
export type Head = { mem: string; memHot: boolean; cpu: string; cpuHot: boolean; disk: string; diskHot: boolean; live: string }
/** What the pane draws: the drawing in flow (`rest`) with newer drawings laid over it, and the text under it. */
export type Frame = { view: View; rest: Layer | null; layers: Layer[]; head: Head | null; sections: Section[]; note: string | null; glance: string }
export type Prefs = { view: View; open: boolean; pinCpu: boolean; pinDisk: boolean }

declare module 'claude-code' {
  interface PluginState {
    /** calm: still drawings, no looping animation, a reading every 4 seconds.
     *  statusLine: show memory and the top app in the status line while the collector runs. */
    'system-alloc': { frame: Shaped<Frame>; prefs: Shaped<Prefs>; calm: Shaped<boolean>; statusLine: Shaped<boolean> }
  }
}
