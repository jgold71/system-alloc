# system-alloc

**System Allocation**: a live view of your Windows PC's memory, CPU and disk, app by app, with
plain-English answers to "why is it so high?"

It shows in a **pane beside the chat** in Claude Code, like session-viz, or in **its own window**.
It's read-only. It never stops or changes anything, and it only answers requests from your own PC.
Windows 10 or 11, with PowerShell 7 (`pwsh`) or Windows PowerShell 5.1.

## Three views

You can switch between them at any time with the buttons at the top of the pane or window.

| View | Parameter | What you see |
|---|---|---|
| **Blob** (default) | `blob` | Apps as blobs: size is memory, height is CPU, sparks are I/O |
| **Orbit** | `orb` | The session-viz floor: your PC is the hub, apps sit on the ring, pulses show CPU and I/O |
| **Blox** | `blox` | A column of LED blocks per app for CPU, memory and disk, with peak hold |

Under every view:

- **Why is memory at N%?** Always shown. A bar shows where every GB of in-use memory goes: each big
  app, Windows' own memory, virtual machines, and what's available. Findings name the causes, such
  as long uptime, apps open for days, memory compression, heavy drivers or VMs, and what each would
  free.
- **Why is CPU / the disk at N%?** These appear by themselves when either stays above 50%, and go
  away below 40%. They name the busiest apps and processes, what started them, how long they've been
  busy, and what they're likely doing: a security scan, indexing, an update, a build, a VM, or paging
  because RAM is short. In the pane, the **Why CPU?** and **Why disk?** buttons open either one any
  time; in the window, click the CPU or Disk total.
- In the window, click any app to see every process inside it, with its PID, memory, CPU, I/O,
  start time and what started it. In the pane, hover anything for its exact numbers.
- **Claude, part by part.** Claude's memory is split into its windows, graphics, app core and
  helpers, and **each Claude Code session** gets its own slice, named by its project and model, with
  every shell, MCP server and dev server it started counted in, and the **subagents** running
  inside it listed by type, description and model. (Subagents have no process of their own, so
  their cost is part of their session's.) The memory "why" says what each part
  costs, suggests archiving sessions when three or more are open, and when Claude is busy the CPU
  "why" says which part is working.
- **Developer tools by name.** Android emulators (with the AVD and the RAM it gives the guest), the
  Android Debug Bridge, Gradle and Kotlin daemons, WSL and Docker Desktop each show as one app with
  their helpers, and the "why" explains what each is.
- **Free up memory.** A ranked list of what you could do and what each frees: close the emulator
  (`adb emu kill`), stop Gradle (`.\gradlew --stop`), shut down WSL (`wsl --shutdown`), quit Docker,
  archive idle Claude Code sessions, stop leftover shells and Node processes, restart apps that have
  grown steadily or been open for days, quit big apps that have sat idle. Commands have a Copy
  button in the window. Nothing is ever done for you.
- **Leaks and alerts.** While the window or pane is open it watches each app's memory, and flags
  one that has grown 300 MB or more, steadily, over 15 minutes or longer. The pane sends a desktop
  notification when memory stays at 90% or more for a minute (at most every 30 minutes); in the
  window, turn that on with **Alert me when memory stays above 90%**.
- **Every process gets a label.** Browser and Electron apps (Chrome, Edge, Slack, Notion, Teams...)
  show which processes are windows, graphics, network or helpers, and Node, Python and Java
  processes show the package or script they run, such as an MCP server's name. Click any app in the
  window to see what it's made of.

## In Claude Code: the pane

Open System Allocation beside the chat:

```text
/system-alloc blob
/system-alloc orb
/system-alloc blox
```

| Command | What it does |
|---|---|
| `/system-alloc` or `/system-alloc blob` | Opens the pane on Blob |
| `/system-alloc orb` / `blox` | Opens it on Orbit or Blox |
| `/system-alloc status off` / `status on` | Hides or shows memory in the status line |
| `/system-alloc calm` / `animate` | Still drawings updated every 4 seconds, or back to animated. The **Calm** button (m) does the same |
| `/system-alloc window` | Opens the current view in its own window instead |
| `/system-alloc close` | Closes the pane. The collector keeps running |

In the pane, the buttons **Blob**, **Orbit** and **Blox** (keys 1, 2, 3) switch views, **Why CPU?**
(c) and **Why disk?** (d) pin those sections open, and **Open window** (w) opens the window. The
header shows memory, CPU and disk, each amber when it's high. The drawing redraws every 2 seconds and
glides from one drawing to the next. Minimized, the pane shows one line of totals. In a terminal
session it shows the text breakdown with colored bars.

The pane starts the collector itself if it isn't running, and only polls while it's open. The old
codes `bl` and `tet` still work. If another plugin also has a `system-alloc` command, use the full
name, `/system-alloc:system-alloc`.

## In Claude Code: it keeps an eye on things

- **Status line.** While the collector runs, the status line under the prompt shows memory and the
  biggest app, such as `MEM 94% · top: Android Studio 2.7 GB`. At 85% or more it adds the quickest
  win: `close the Android emulator: frees up to 2.6 GB`. `/system-alloc status off` hides it.
- **Before heavy commands.** When Claude starts a build, an install, containers or an emulator
  (Gradle, npm/pnpm/yarn/bun, Docker, cargo, dotnet, Maven, Bazel, web builds, `emulator -avd`) while
  memory is at 85% or more, a toast tells you right away, and Claude gets a note with the result
  saying what's using memory and what would free it. So if the build is slow or runs out of memory,
  Claude knows why and can suggest the fix. Nothing is ever blocked, Claude is told never to close
  apps or stop processes without asking you, and each kind of command is flagged at most once every
  10 minutes.

## In Claude Code: just ask

Ask in plain words, such as "why is my memory so high?", "what's using my RAM?" or "why is my CPU
pegged?". Claude reads the live numbers and answers, with no command needed. If it ever answers
without real numbers, say "use system-alloc".

## Install

- **From your organization's plugin library**, once it's published there: enable `system-alloc`
  from the plugin library on claude.ai.
- **From GitHub**: type this into Claude Code's message box, then pick where to install it and
  confirm. It works in the desktop app and the terminal, with nothing else to install.

  ```text
  /plugin install system-alloc --marketplace jgold71/system-alloc
  ```

  That needs Claude Code 2.1.275 or later. On an older version, or from a clone or a shared folder,
  add the marketplace first (`/plugin marketplace add jgold71/system-alloc`, or its folder path),
  then `/plugin install system-alloc@system-alloc`. With the `claude` command-line tool, the
  same steps also work in PowerShell as `claude plugin marketplace add ...` and
  `claude plugin install ...`.

If `/system-alloc` isn't recognized right after installing, type `/reload-plugins`. To get new
versions automatically, type `/plugin`, open **Marketplaces**, pick **system-alloc** and turn on
auto-update. Claude Code leaves it off for marketplaces outside its official ones.

## On its own, without Claude

Run the launcher from the plugin's `skills/system-alloc-explain/scripts` folder:

```powershell
.\start.ps1
```

It starts the collector in the background and opens System Allocation on the Blob view in its own
app window: its own taskbar icon, no address bar or tabs. It uses Edge, which comes with Windows (or
Chrome if Edge isn't there). Closing the window leaves the collector running, so reopening is instant.

To launch it like any other app, add a **System Allocation** shortcut to your desktop and Start menu:

```powershell
.\start.ps1 -InstallShortcut
```

| Command | What it does |
|---|---|
| `.\start.ps1 -View orb` | Opens on another view: `blob` (the default), `orb` or `blox`. |
| `.\start.ps1 -Admin` | Starts in admin mode (Windows asks you to approve). Measures shared memory for services too. |
| `.\start.ps1 -Browser` | Opens it as a tab in your default browser instead of its own window. |
| `.\start.ps1 -LowPower` | Opens it in low power: still drawings, redrawn twice a second. `-LowPower:$false` turns it off. |
| `.\start.ps1 -NoOpen` | Starts the collector without opening anything. |
| `.\start.ps1 -Status` | Says whether it's running, and whether it's in admin mode. |
| `.\start.ps1 -Stop` | Stops the collector. |
| `.\start.ps1 -Port 8766` | Runs another copy on another port. |
| `.\start.ps1 -RemoveShortcut` | Removes the desktop and Start menu shortcuts. |

The shortcut points at this copy of the plugin. If the plugin moves or updates to a new version, run
`-InstallShortcut` again. Links to a view work too: `http://localhost:8765/#orb` or `#blox`.

## Admin mode

Without admin rights, shared memory is measured for your own apps only. With `-Admin` it covers
services as well, so less memory shows as "not yet explained". Windows asks you to approve it. If
the collector is already running without admin, run `-Stop` first.

## How it's measured

- **Own memory** is the same figure as Task Manager's Memory column (private working set).
- **"With shared"** (the default) adds each app's fair share of pages it shares with other
  processes, such as DLLs. A page shared by four processes counts a quarter to each. "Own only"
  switches back to the Task Manager figure.
- **Windows' own memory** comes from the resident memory counters: kernel pools, drivers, system
  code and the file cache.
- **Held outside any process** is what's left. It's usually memory a driver or a virtual machine
  holds directly. The page lists your VMs and their sizes next to it.
- **CPU** is the share of all cores. Interrupt and driver time is shown separately, because no app
  is charged for it.
- **Disk** is how much of the time each physical disk is busy, the same measure as Task Manager's
  Disk %. Per-app reads and writes count network traffic too, so they're a lead rather than an exact
  disk figure.
- Web views and console windows count toward the app that opened them.

## What it costs

Measured on a 12-core, 16 GB laptop, as CPU time per minute and as a share of one core:

| Piece | Memory | CPU |
|---|---|---|
| Collector, with nothing watching | about 75 MB | under 0.1 s a minute (0.1% of one core) |
| Collector, while the window or pane reads it every second | about 75 MB | about 1 s a minute (1.7% of one core), including a once-a-minute shared-memory scan |
| App window, visible | about 200 to 250 MB | about 1 to 3% of one core, in normal or low power mode |
| App window, hidden or minimized | the same | next to nothing: it draws nothing and reads every 15 seconds |

The window animates at 30 frames a second at most, and its glows are drawn without canvas blur,
which made it about 5 times cheaper than before. **Low power** (the button, or
`.\start.ps1 -LowPower`) draws still pictures twice a second. In the pane, **Calm**
(`/system-alloc calm`) removes every looping animation, and the pane draws nothing while it's behind
another tab or minimized. The collector pauses its shared-memory scan when nothing has asked for
data for a minute.

Close the app window when you don't need it. `.\start.ps1 -Stop` stops everything.

## Troubleshooting

| What you see | What to do |
|---|---|
| "Waiting for the collector" | Run `.\start.ps1 -NoOpen`, or ask Claude to start it. Check with `-Status`. |
| A script-policy error when starting | Your PowerShell execution policy blocks the script. Ask IT, or run `Unblock-File` on the scripts if they were downloaded. |
| Port 8765 is taken | Use `-Port 8766` on every command, and open `http://localhost:8766`. |
| A large "not yet explained" slice | Run in admin mode. What remains is usually a VM or a driver: try `wsl --shutdown` and watch it. |
| An app window still shows old names after an update | Reload it with F5. |

## Files

| File | What it is |
|---|---|
| `hooks/register.tsx` | The pane and the `/system-alloc` command: polling, drawing, buttons |
| `hooks/lib/model.ts` | Groups processes into apps and writes the "why" sections for the pane |
| `hooks/lib/scenes.ts` | The three views as animated SVG for the pane |
| `hooks/register.test.tsx` | The pane's tests (`claude plugin test`) |
| `types/index.d.ts` | The pane's saved state |
| `skills/system-alloc-explain/SKILL.md` | Tells Claude how to answer "why is it high?" from the data and open views |
| `skills/system-alloc-explain/scripts/start.ps1` | Launcher |
| `skills/system-alloc-explain/scripts/collector.ps1` | Reads the counters and serves the window page and `api/stats` |
| `skills/system-alloc-explain/scripts/system-alloc.html` | The window page, with all three views |
