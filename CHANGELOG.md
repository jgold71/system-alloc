# Changelog

## 0.5.0 (2026-12-02)

- **Claude knows your machine.** The status line shows memory and the biggest app while the
  collector runs, with the quickest win at 85% or more (`/system-alloc status off` hides it). When
  Claude starts a heavy command (Gradle, npm/pnpm/yarn/bun, Docker, cargo, dotnet, Maven, Bazel, web
  builds, an emulator) while memory is at 85% or more, a toast says so and Claude gets a note with
  the result naming what uses memory and what would free it. Nothing is blocked, and Claude is told
  never to close apps or stop processes without asking.
- **Tested in Claude Code.** The plugin passes `claude plugin validate` and its 9 tests under
  `claude plugin test`. Running them caught a bug that would have kept the module from loading.
- **An icon** for the plugin listing.
- **Lower cost.** The window animates at 30 frames a second instead of the screen's full rate (121 on
  a 120 Hz screen), about 5 times less work, and has a **Low power** mode: still drawings twice a
  second and data every 2 seconds, about 45 times less. Hidden or minimized, it draws nothing and
  reads every 15 seconds. The pane stacks two animated drawings instead of four, draws nothing while
  it's behind another tab or minimized (reading every 10 seconds), and has a **Calm** mode
  (`/system-alloc calm`, or the Calm button) with no looping animation and a reading every 4 seconds.
  The collector pauses its shared-memory scan when nothing has asked for data for a minute.
- **Cheaper still.** The window's glows and label outlines no longer use canvas blur: measured back
  to back, the visible window went from 7.4% to 1.5% of one core. The collector's shared-memory scan
  runs once a minute instead of every 15 seconds, cutting its cost while watched from about 2.5 s to
  1 s of CPU a minute. `start.ps1 -LowPower` opens the window in low power. The README's cost table
  has the new measurements.

- **Developer tools by name.** Android emulators (with the AVD and its guest RAM, read from the
  AVD's config), the Android Debug Bridge, Gradle and Kotlin daemons, WSL and Docker Desktop each
  show as one app with their helpers. Emulator guest RAM is counted among the likely holders of
  memory that sits in no process. Node and Java apps split by package or main class.
- **Free up memory.** A ranked list of actions with what each frees and a command to copy where
  there is one: the emulator, Gradle, Kotlin, WSL, Docker, idle Claude Code sessions, leftover shells
  and Node processes, steadily growing apps, apps open for days, and big idle apps. Read-only:
  nothing is run for you.
- **Leak detection and a memory alert.** Apps that grow steadily (300 MB+, 15+ minutes) are
  flagged. The pane notifies when memory stays at 90%+ for a minute; the window can too, once you
  turn it on.
- The collector no longer calls itself a leftover process; it shows as "this monitor".

- **Running subagents.** Each Claude Code session lists the subagents running inside it, with their
  type, description and model, in the window, the pane and the "why" sections. They're read from
  the small record Claude Code keeps next to each transcript; subagents share their session's
  process, so their cost is shown as part of the session's.

- **Claude, part by part.** Claude's memory and CPU are broken down into its windows, graphics, app
  core, helpers, MCP servers, and each Claude Code session with the tools it started, named by
  project and model. In the window, click Claude (or any app) for a "what it's made of" bar; the
  memory "why" in the window and the pane lists the parts, and suggests archiving sessions when
  three or more are open.
- **Process labels.** The collector reads each process's command line once and keeps only a short
  label: the Chromium/Electron role (window, graphics, network...), the package or script a Node,
  Python or Java process runs, and for Claude Code its model, session and project folder name.
  Command lines themselves never leave the collector.

- **Renamed to `system-alloc`.** The plugin and its marketplace were `system-alloc-bl`; both are
  now `system-alloc`. If you installed the old name, stop its collector with the old
  `start.ps1 -Stop` (the new one won't find it), then remove it with
  `/plugin uninstall system-alloc-bl@system-alloc-bl`, then install the new one. If you made a
  desktop shortcut, run `start.ps1 -InstallShortcut` again.
- **One-line install.** `/plugin install system-alloc --marketplace jgold71/system-alloc`, typed
  into Claude Code's message box. The READMEs now lead with slash commands, so the `claude`
  command-line tool is optional, and cover older versions, local folders, auto-update and the
  common install errors.
- **Sparks are easier to see.** I/O sparks are bigger and brighter, with a glow and a trail, fly
  farther and last longer, in both the window and the pane. Any I/O at all now shows sparks.
- The manifests list the display name **System Allocation**, a category, tags and links.
- Licensed under [MIT](LICENSE).

## 0.4.0 (2026-12-01)

- **A pane beside the chat.** `/system-alloc blob | orb | blox` opens System Allocation in a pane in
  Claude Code, like session-viz: animated views that glide between redraws, live totals, and the
  memory, CPU and disk "why" sections. `/system-alloc window` opens the window instead, and
  `/system-alloc close` closes the pane. In a terminal session it shows a text breakdown.
- `/system-alloc` is now the pane's command. The skill that answers questions is renamed
  `system-alloc-explain` and works in the background: Claude uses it when you ask in plain words.
- The scripts moved to `skills/system-alloc-explain/scripts`. Run `start.ps1 -InstallShortcut` again
  if you made a shortcut before this version.

## 0.3.0 (2026-12-01)

- The views are now **Blob**, **Orbit** and **Blox**, and their parameters are `blob`, `orb` and
  `blox`: `/system-alloc blox`, `start.ps1 -View blox`, `http://localhost:8765/#blox`. The old codes
  `bl` and `tet` still work when you ask Claude, and old `#bl` / `#tet` links still open the right view.
- The page's title is **System Allocation**.
- Asking "why is my memory so high?" in plain words is enough: Claude reads the live data and answers
  without opening a window.
- The README covers asking, admin mode, what it costs, and troubleshooting.

## 0.2.0 (2026-12-01)

- Three views: the original blob view plus Orbit and a meter view, with a switcher on the page.
- "Why is CPU / the disk at N%?" sections appear above 50%, or on a click of the CPU or Disk total.
- The collector reads disk busy time, page-file traffic and interrupt time.
- `/system-alloc` with a view parameter, and `start.ps1 -View`.
- Opens in its own app window, with an optional desktop and Start menu shortcut.

## 0.1.0 (2026-12-01)

- First version: a live view of memory, CPU and I/O by app, with "why is memory at N%?".
- Admin mode, fair-share shared memory, and VM and driver memory accounting.
