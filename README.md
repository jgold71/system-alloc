# system-alloc marketplace

A Claude Code plugin marketplace with one plugin, [system-alloc](plugins/system-alloc/README.md):
**System Allocation**, a live view of your Windows PC's memory, CPU and disk by app, as a Blob, Orbit
or Blox, with plain-English answers to why each one is high.

## Install

Type this into Claude Code's message box. It works in the desktop app and in the terminal, and you
don't need anything else installed.

```text
/plugin install system-alloc --marketplace jgold71/system-alloc
```

Pick where to install it (just for you is fine), and confirm. That's it: ask "why is my memory so
high?", or open the pane beside the chat on a view:

```text
/system-alloc blob
/system-alloc orb
/system-alloc blox
```

The one-line install needs Claude Code 2.1.275 or later. On an older version, or to install from
somewhere other than GitHub, add the marketplace first, then install from it:

| From | First line |
|---|---|
| GitHub | `/plugin marketplace add jgold71/system-alloc` |
| Any git URL | `/plugin marketplace add https://github.com/jgold71/system-alloc.git` |
| A clone or a shared folder | `/plugin marketplace add D:\path\to\system-alloc` |

The second line is always `/plugin install system-alloc@system-alloc`.

If you have the `claude` command-line tool, the same steps work in PowerShell as
`claude plugin marketplace add ...` and `claude plugin install ...`. You don't need it: the slash
commands above do the same thing.

### If something goes wrong

| What you see | What to do |
|---|---|
| `claude : The term 'claude' is not recognized` in PowerShell | You don't have the command-line tool, and don't need it. Type the `/plugin` lines into Claude Code's message box instead. |
| `--marketplace` isn't recognized | Your Claude Code is older than 2.1.275. Use the two-line install above, or update Claude Code. |
| `/system-alloc` isn't recognized after installing | Type `/reload-plugins`, or start a new session. |
| The pane says "Waiting for the collector" | Ask Claude to start it, or see [Troubleshooting](plugins/system-alloc/README.md#troubleshooting). |
| It doesn't run on a Mac or Linux | System Allocation is Windows 10 and 11 only, for now. |

## Update

The easiest way is to turn on auto-update once: type `/plugin`, open **Marketplaces**, pick
**system-alloc** and turn on auto-update. New versions then install by themselves when a session
starts. Claude Code leaves auto-update off for marketplaces outside its official ones, so it's worth
the one step.

To update by hand instead, type `/plugin`, open **Marketplaces**, pick **system-alloc** and choose
**Update marketplace**. That also updates the plugin. Then type `/reload-plugins`.

## Remove

If you added the desktop shortcut, run `start.ps1 -RemoveShortcut` first, and `start.ps1 -Stop` to
stop the collector. Then:

```text
/plugin uninstall system-alloc@system-alloc
```

and confirm in the panel that opens.

## Use it without Claude

```powershell
.\plugins\system-alloc\skills\system-alloc-explain\scripts\start.ps1
```

See the [plugin README](plugins/system-alloc/README.md) for every option, and the
[changelog](CHANGELOG.md) for what changed in each version.

## License

[MIT](LICENSE)
