---
name: system-alloc-explain
description: Explains why this Windows PC's memory, RAM, CPU or disk is high, from System Allocation's live per-app data, and opens its views (blob, orb = Orbit, blox) in a pane beside the chat or in their own window. Use when the user asks why memory, RAM, CPU or disk is high, what is using their memory, why their PC is slow, or asks to open the blob, orbit or blox view (once called lava lamp and mixing desk) or the system monitor.
user-invocable: false
---

# System Allocation: answering and opening views

A local collector reads every process's CPU, memory, disk and I/O once a second and serves its data
at `http://localhost:8765`. Windows only. Read-only: it never stops or changes anything, and it only
answers requests from this PC.

The scripts are in `scripts/` under this skill's base directory (shown when the skill loads).

The person opens the **pane** beside the chat themselves, with the `/system-alloc` command of this
plugin: `/system-alloc blob`, `/system-alloc orb`, `/system-alloc blox`, `/system-alloc window`,
`/system-alloc close`. You can't run that command for them.

## The views

| Code | View | Link (own window) |
|---|---|---|
| `blob` (the default) | **Blob**: blobs sized by memory, height is CPU, sparks are I/O | `http://localhost:8765/` |
| `orb` | **Orbit**: the session-viz floor, with the PC as the hub and apps on the ring | `http://localhost:8765/#orb` |
| `blox` | **Blox**: a column of LED blocks per app for CPU, memory and disk | `http://localhost:8765/#blox` |

Accept "orbit", and the old names ("bl", "tet", "lava lamp", "mixing desk").

## When the user asks a question

For "why is my memory so high?" and the like, don't open anything. Start the collector if needed
(step 1 below), read the data and answer from it (see "Answer 'why is it high?'"). Then say, in one
line, that `/system-alloc` shows it live beside the chat.

## When the user asks to see a view

1. Start the collector, or confirm it's already running. This returns within a few seconds:

   ```
   pwsh -NoProfile -File "<base directory>/scripts/start.ps1" -NoOpen
   ```

   If `pwsh` is missing, use `powershell` instead; both work.
2. In the Claude desktop app, tell the user to type `/system-alloc <view>` to open it in the pane
   beside the chat. If they want it in **its own window**, or aren't in Claude Code, open it with:

   ```
   pwsh -NoProfile -File "<base directory>/scripts/start.ps1" -View <blob|orb|blox>
   ```

   - `-Browser` opens it as a normal browser tab instead.
   - To put "System Allocation" on the desktop and Start menu, run `start.ps1 -InstallShortcut`
     (only when the user asks; `-RemoveShortcut` undoes it).
3. Tell the user, in a line or two, which view is open and what it shows.

## What the pane and the window explain

- **Memory**, always: where every GB of in-use memory goes, with findings.
- **CPU** and **Disk**: a "Why is it at N%?" section appears on its own when either stays above
  50% (a few seconds' average). It goes away below 40%. In the window, clicking the CPU or Disk total
  pins it open; in the pane, the "Why CPU?" and "Why disk?" buttons do.

## Answer "why is it high?"

Read the live data with `Invoke-RestMethod http://localhost:8765/api/stats` (PowerShell). Sizes are MB.

- **Memory:** in use = `total - avail`; percent = in use / `total`.
- `procs[]`: `name`, `pid`, `ppid`, `desc` (friendly name), `mem` (own memory, the same as Task
  Manager's Memory column), `shared` (fair share of memory shared with other processes, or null if
  not measured), `cpu` (% of all cores), `io` (MB/s, every read and write, network included),
  `start` (ms since 1970, UTC). For `Memory Compression`, use `ws` instead of `mem`.
- Group processes by `name` to get apps. `msedgewebview2.exe` and `conhost.exe` belong to the app
  that started them (follow `ppid`).
- `role` (when present) says what a Chromium/Electron process does: `renderer` (a window's content),
  `gpu` (graphics), `network`, `node service`, `audio`, `video capture`, `storage`, `crash reporter`,
  `extension` or `helper`. The process of that app with no `role` that the others hang off is its core.
  `role: "claude code"` marks a Claude Code session, with `cc`: `from` (`app` or `terminal`),
  `model`, `session` (its id), `project` (the folder it works in) and `ver`.
- `hint` (when present) is the package or script a runtime runs (node, python, java...), such as an
  MCP server's package name. Use it to say what a node or python process is.

## Break down Claude

When the user asks what Claude (or Claude Code) is doing or why it uses so much, or Claude is in the
top apps, break the `claude.exe` processes down instead of giving one total:

- **Windows** (`renderer`): the interface, one per window or pane. Usually the biggest part.
- **Graphics** (`gpu`): draws the screen. High CPU here means animations or a pane that redraws.
- **App core**: the `claude.exe` with no `role` that the others hang off.
- **Helpers**: `network`, `node service` (the app's background services that run sessions and
  connectors), `audio`, `video capture`, `crash reporter`.
- **Each Claude Code session** (`role: "claude code"`): name it by `cc.project` and `cc.model`, and
  add every process it started (follow `ppid` down from it: shells, `node` MCP servers, dev servers,
  builds). That's what the session really costs.
- **MCP servers and extensions**: other processes the desktop app started (under its `node service`
  processes), outside any session.

Say what would free what: archiving a session ends its process and its tools; closing a window or
pane frees its renderer; the app core and helpers stay while Claude is open. Three or more sessions,
or sessions that are idle (`cpu` near 0), are worth pointing out. The window and the pane show the
same breakdown: click Claude in the window for "what it's made of".
- `km`: Windows' own resident memory: `pagedRes` + `nonpaged` (kernel pools), `driverRes` +
  `codeRes` + `cacheRes` (drivers, system code, file cache), `modified` (waiting to be written),
  `hvRoot` (hypervisor).
- `vms[]`: Hyper-V / WSL virtual machines: `name`, `mb` (size it may use), `deposited`.
- What's left after apps (own + shared), `km` and VM deposits is memory held outside any process,
  usually by a driver or a VM. Compare it with each VM's size.
- **CPU:** `cpu` is the total. `cpux.interrupt` + `cpux.dpc` is driver and interrupt time no app is charged for.
- **Disk:** `disk.disks[]` has `name` and `active` (% of time busy); `disk.read` / `disk.write` (MB/s);
  `disk.queue` (requests waiting); `disk.pagesIn` / `disk.pagesOut` (MB/s to and from the page
  file, which means RAM is short).
- `uptime` is in seconds. `admin` says whether shared memory covers services too.

Name the top three apps with their size and process count, then the causes: long uptime, apps open
for days, compressed memory over 1 GB (memory pressure), non-paged pool over 1.4 GB, memory held
outside processes next to the VM sizes, a single process maxing out one core, heavy paging, or a
security scan, indexer, update, build or VM doing the work. Say what each one would free.

## Admin mode

Without admin, shared memory is measured for the user's own apps only. With admin it covers
services too. `start.ps1 -Admin` starts it elevated: Windows shows a prompt that **the user** must
approve. Never approve it for them. If a collector is already running without admin, run
`start.ps1 -Stop` first.

## Other commands

- `start.ps1 -Status`: whether it's running, and in admin mode or not.
- `start.ps1 -Stop`: stop the collector the launcher started.
- `start.ps1 -Port 8766`: run a second copy on another port.

## Rules

- Don't end or restart the user's processes yourself. Suggest it, and let them decide.
- Leave the collector running unless the user asks you to stop it.
