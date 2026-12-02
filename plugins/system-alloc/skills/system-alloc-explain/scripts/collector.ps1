<#
  System Allocation collector (system-alloc plugin).
  Reads this PC's live CPU, memory, disk and I/O for every process once a second and serves
  the System Allocation page at http://localhost:8765/ . Read-only: it never changes or stops anything.
  It answers only requests addressed to localhost, so nothing leaves this machine.
  Works in PowerShell 7 (pwsh) and Windows PowerShell 5.1.

  Usually started by start.ps1. To run it in the foreground instead:
                pwsh -File .\collector.ps1 [-Port 8765]        (Ctrl+C to stop)
  Admin mode:   run the same command from a PowerShell window opened with "Run as administrator".
                Admin mode measures shared memory for every process, services included, instead of
                only your own apps. Everything else works the same.
#>
param([int]$Port = 8765)
$ErrorActionPreference = 'Stop'

$probe = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public static class LavaProbe
{
    [StructLayout(LayoutKind.Sequential)]
    private struct PERF_INFO
    {
        public uint cb;
        public UIntPtr CommitTotal, CommitLimit, CommitPeak, PhysicalTotal, PhysicalAvailable, SystemCache,
                       KernelTotal, KernelPaged, KernelNonpaged, PageSize;
        public uint HandleCount, ProcessCount, ThreadCount;
    }
    [StructLayout(LayoutKind.Explicit)]
    private struct FMTV { [FieldOffset(0)] public uint CStatus; [FieldOffset(8)] public double Value; }

    [DllImport("ntdll.dll")] private static extern int NtQuerySystemInformation(int cls, IntPtr buf, int len, out int ret);
    [DllImport("ntdll.dll")] private static extern int NtQueryInformationProcess(IntPtr h, int cls, IntPtr buf, int len, out int ret);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("psapi.dll")] private static extern bool GetPerformanceInfo(ref PERF_INFO p, uint cb);
    [DllImport("psapi.dll", SetLastError = true)] private static extern bool QueryWorkingSet(IntPtr h, IntPtr buf, int size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageNameW(IntPtr h, uint flags, StringBuilder sb, ref uint size);
    [DllImport("kernel32.dll")] private static extern bool GetPhysicallyInstalledSystemMemory(out ulong kb);
    [DllImport("kernel32.dll")] private static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
    [DllImport("kernel32.dll")] private static extern ulong GetTickCount64();
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] private static extern int PdhOpenQueryW(string src, IntPtr user, out IntPtr q);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] private static extern int PdhAddEnglishCounterW(IntPtr q, string path, IntPtr user, out IntPtr c);
    [DllImport("pdh.dll")] private static extern int PdhCollectQueryData(IntPtr q);
    [DllImport("pdh.dll")] private static extern int PdhGetFormattedCounterValue(IntPtr c, uint fmt, out uint type, out FMTV v);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] private static extern int PdhGetFormattedCounterArrayW(IntPtr c, uint fmt, ref uint size, out uint count, IntPtr buf);

    private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, PROCESS_QUERY_INFORMATION = 0x0400, PROCESS_VM_READ = 0x0010;
    private const uint PDH_FMT = 0x200 | 0x8000;   // double, no cap at 100
    private const double MB = 1048576.0, PAGE_MB = 4096 / 1048576.0;
    private static readonly CultureInfo IC = CultureInfo.InvariantCulture;

    public static bool Admin;

    private static readonly Dictionary<string, string> descCache = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    private static Dictionary<string, long[]> prev = new Dictionary<string, long[]>();
    private static Dictionary<string, string> pathCache = new Dictionary<string, string>();
    private static Dictionary<string, string> infoCache = new Dictionary<string, string>();
    private static long prevWall, prevIdle, prevKernel, prevUser;
    private static int bufLen = 1 << 20;

    private static string Esc(string s)
    {
        if (s == null) return "null";
        var b = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"') b.Append("\\\"");
            else if (c == '\\') b.Append("\\\\");
            else if (c < 0x20) b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }
    private static string N(double v) { return v.ToString("0.###", IC); }
    private static long UnixMs(DateTime utc) { return (long)(utc - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; }

    private static string Describe(string path)
    {
        if (path == null) return null;
        string d;
        if (descCache.TryGetValue(path, out d)) return d;
        try { d = FileVersionInfo.GetVersionInfo(path).FileDescription; } catch { d = null; }
        if (d != null) d = d.Trim();
        if (string.IsNullOrEmpty(d)) d = null;
        descCache[path] = d;
        return d;
    }

    /* ---------- What a process is, from its command line ----------
       Read once per process. Only short labels leave this method: a Chromium/Electron role
       (window, graphics, network...), the script or package a Node/Python process runs, and for
       Claude Code its version, model, session and project folder name. Never the command line itself. */
    private static string CommandLine(uint pid)
    {
        IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            int len = 8192;
            for (int attempt = 0; attempt < 3; attempt++)
            {
                IntPtr b = Marshal.AllocHGlobal(len);
                try
                {
                    int ret;
                    int st = NtQueryInformationProcess(h, 60, b, len, out ret);   // ProcessCommandLineInformation
                    if (st == 0)
                    {
                        int l = (ushort)Marshal.ReadInt16(b, 0);
                        IntPtr s = Marshal.ReadIntPtr(b, IntPtr.Size == 8 ? 8 : 4);
                        return s == IntPtr.Zero || l == 0 ? null : Marshal.PtrToStringUni(s, l / 2);
                    }
                    if (st == unchecked((int)0xC0000004) || st == unchecked((int)0xC0000023) || st == unchecked((int)0x80000005)) { len = Math.Max(len * 2, ret + 64); continue; }
                    return null;
                }
                finally { Marshal.FreeHGlobal(b); }
            }
            return null;
        }
        catch { return null; }
        finally { CloseHandle(h); }
    }

    // The value of --flag=value or --flag value, quotes removed. null if absent.
    private static string Arg(string cmd, string flag)
    {
        int i = cmd.IndexOf(flag, StringComparison.Ordinal);
        while (i >= 0)
        {
            int j = i + flag.Length;
            bool start = i == 0 || cmd[i - 1] == ' ' || cmd[i - 1] == '"';
            if (start && j < cmd.Length && (cmd[j] == '=' || cmd[j] == ' '))
            {
                j++;
                while (j < cmd.Length && cmd[j] == ' ') j++;
                bool q = j < cmd.Length && cmd[j] == '"';
                if (q) j++;
                int k = j;
                while (k < cmd.Length && (q ? cmd[k] != '"' : cmd[k] != ' ')) k++;
                string v = cmd.Substring(j, k - j);
                return v.StartsWith("--") ? null : v;
            }
            i = cmd.IndexOf(flag, i + 1, StringComparison.Ordinal);
        }
        return null;
    }

    private static List<string> Tokens(string cmd)
    {
        var t = new List<string>();
        var cur = new StringBuilder();
        bool q = false, any = false;
        foreach (char c in cmd)
        {
            if (c == '"') { q = !q; any = true; continue; }
            if (c == ' ' && !q) { if (any) { t.Add(cur.ToString()); cur.Length = 0; any = false; } continue; }
            cur.Append(c); any = true;
        }
        if (any) t.Add(cur.ToString());
        return t;
    }

    private static readonly HashSet<string> Runtimes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        { "node.exe", "bun.exe", "deno.exe", "python.exe", "pythonw.exe", "python3.exe", "uv.exe", "uvx.exe", "npx.exe", "npm.exe", "pnpm.exe", "yarn.exe", "java.exe", "dotnet.exe" };
    private static readonly HashSet<string> Generic = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        { "index.js", "index.mjs", "index.cjs", "cli.js", "cli.mjs", "main.js", "main.mjs", "server.js", "server.mjs", "run.js", "start.js", "__main__.py", "main.py", "server.py", "app.py" };
    private static readonly HashSet<string> Plain = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        { "dist", "build", "lib", "bin", "src", "out", "cjs", "esm", "scripts" };

    // What a runtime (node, python, ...) is running: a package name or the script's name, never its full path.
    private static string Hint(string name, string cmd)
    {
        if (!Runtimes.Contains(name)) return null;
        var t = Tokens(cmd);
        bool java = name.Equals("java.exe", StringComparison.OrdinalIgnoreCase);
        for (int i = 1; i < t.Count; i++)
        {
            string a = t[i];
            if (a == "-m" || a == "-jar") { return i + 1 < t.Count ? Short(t[i + 1]) : null; }
            if (ValueFlags.Contains(a)) { i++; continue; }
            if (a.StartsWith("-") || a.StartsWith("@")  && java) continue;
            if (a == "run" || a == "exec" || a == "x" || a == "dlx" || a == "tool") continue;
            // A Java main class such as org.gradle.launcher.daemon.bootstrap.GradleDaemon: keep the class name
            if (java && a.IndexOf('/') < 0 && a.IndexOf('\\') < 0 && a.IndexOf('.') > 0) { int d = a.LastIndexOf('.'); return a.Substring(d + 1); }
            return Short(a);
        }
        return null;
    }
    // Options whose value is the next argument, so it isn't mistaken for the script
    private static readonly HashSet<string> ValueFlags = new HashSet<string>(StringComparer.Ordinal)
        { "-cp", "-classpath", "--class-path", "-p", "--module-path", "--add-opens", "--add-exports", "-r", "--require", "--import", "--loader", "--experimental-loader", "-e", "--eval", "-c", "--with", "--from", "--python", "--project", "--directory" };
    private static string Short(string a)
    {
        string s = a.Replace('\\', '/');
        int nm = s.LastIndexOf("/node_modules/", StringComparison.OrdinalIgnoreCase);
        if (nm >= 0)
        {
            var parts = s.Substring(nm + 14).Split('/');
            s = parts[0].StartsWith("@") && parts.Length > 1 ? parts[0] + "/" + parts[1] : parts[0];
        }
        else
        {
            var parts = s.Split(new[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0) return null;
            int i = parts.Length - 1;
            s = parts[i];
            if (Generic.Contains(s))
            {
                int j = i - 1;
                while (j >= 0 && Plain.Contains(parts[j])) j--;
                if (j >= 0 && !parts[j].EndsWith(":")) s = parts[j] + "/" + s;
            }
        }
        return s.Length > 60 ? s.Substring(0, 60) : s;
    }

    private static string Utility(string sub)
    {
        if (sub == null) return "helper";
        if (sub.StartsWith("network.")) return "network";
        if (sub.StartsWith("node.")) return "node service";
        if (sub.StartsWith("audio.")) return "audio";
        if (sub.StartsWith("video_capture.")) return "video capture";
        if (sub.StartsWith("storage.")) return "storage";
        if (sub.IndexOf("Decoder", StringComparison.OrdinalIgnoreCase) >= 0 || sub.StartsWith("media.")) return "media";
        return "helper";
    }

    // The project folder of a Claude Code session, from the "cwd" in the start of its transcript.
    private static readonly Dictionary<string, string> projCache = new Dictionary<string, string>();
    private static readonly Dictionary<string, DateTime> projMiss = new Dictionary<string, DateTime>();
    private static readonly Regex GuidRx =new Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");
    private static readonly Regex CwdRx = new Regex("\"cwd\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
    private static string Project(string session)
    {
        if (session == null || !GuidRx.IsMatch(session)) return null;
        string p;
        if (projCache.TryGetValue(session, out p)) return p;
        DateTime miss;
        if (projMiss.TryGetValue(session, out miss) && (DateTime.UtcNow - miss).TotalSeconds < 30) return null;
        try
        {
            string root = Environment.GetEnvironmentVariable("CLAUDE_CONFIG_DIR");
            if (string.IsNullOrEmpty(root)) root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".claude");
            string projects = Path.Combine(root, "projects");
            if (Directory.Exists(projects))
                foreach (string d in Directory.GetDirectories(projects))
                {
                    string f = Path.Combine(d, session + ".jsonl");
                    if (!File.Exists(f)) continue;
                    sessDir[session] = Path.Combine(d, session);
                    string text;
                    using (var fs = new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                    {
                        var buf = new byte[262144];
                        int n = fs.Read(buf, 0, buf.Length);
                        text = Encoding.UTF8.GetString(buf, 0, n);
                    }
                    var m = CwdRx.Match(text);
                    if (m.Success)
                    {
                        string cwd = m.Groups[1].Value.Replace("\\\\", "\\").Replace("\\/", "/").TrimEnd('\\', '/');
                        p = Path.GetFileName(cwd);
                        if (!string.IsNullOrEmpty(p)) { projCache[session] = p; return p; }
                    }
                }
        }
        catch { }
        projMiss[session] = DateTime.UtcNow;
        return null;
    }

    /* A session's running subagents. They run inside the session's own process, so there's no
       process to see: Claude Code keeps a small record for each one next to the transcript
       (<session>/subagents/agent-*.meta.json), with its type, description, model and whether it
       has finished. That format is Claude Code's own and may change; if it does, this finds nothing. */
    private static readonly Dictionary<string, string> sessDir = new Dictionary<string, string>();
    private static readonly HashSet<string> doneAgents = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    private static readonly Regex FinishedRx = new Regex("\"finished\"\\s*:\\s*true");
    private static string JStr(string json, string field)
    {
        var m = Regex.Match(json, "\"" + field + "\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
        return m.Success ? Regex.Unescape(m.Groups[1].Value) : null;
    }
    private static readonly Regex SessionRx = new Regex("\"session\":\"([0-9a-fA-F-]{36})\"");
    private static string Agents(string info)
    {
        var sm = SessionRx.Match(info);
        string dir;
        if (!sm.Success || !sessDir.TryGetValue(sm.Groups[1].Value, out dir)) return "";
        string sub = Path.Combine(dir, "subagents");
        var sb = new StringBuilder();
        int n = 0;
        try
        {
            if (!Directory.Exists(sub)) return "";
            foreach (string f in Directory.GetFiles(sub, "agent-*.meta.json"))
            {
                if (doneAgents.Contains(f)) continue;
                string text;
                using (var fs = new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (var rd = new StreamReader(fs, Encoding.UTF8)) text = rd.ReadToEnd();
                if (FinishedRx.IsMatch(text)) { doneAgents.Add(f); continue; }
                // A record that's still "running" but whose transcript hasn't moved in 30 minutes is left
                // over from a session that was stopped, not a live subagent.
                string log = f.Substring(0, f.Length - ".meta.json".Length) + ".jsonl";
                DateTime last = File.Exists(log) ? File.GetLastWriteTimeUtc(log) : File.GetLastWriteTimeUtc(f);
                if ((DateTime.UtcNow - last).TotalMinutes > 30) continue;
                string desc = JStr(text, "description");
                if (desc != null && desc.Length > 80) desc = desc.Substring(0, 77) + "...";
                var dm = Regex.Match(text, "\"spawnDepth\"\\s*:\\s*(\\d+)");
                if (n > 0) sb.Append(',');
                sb.Append("{\"type\":").Append(Esc(JStr(text, "agentType")))
                  .Append(",\"desc\":").Append(Esc(desc))
                  .Append(",\"model\":").Append(Esc(JStr(text, "model")))
                  .Append(",\"bg\":").Append(JStr(text, "requestShape") == "background" ? "true" : "false")
                  .Append(",\"depth\":").Append(dm.Success ? dm.Groups[1].Value : "1")
                  .Append(",\"since\":").Append(UnixMs(File.GetCreationTimeUtc(f)))
                  .Append('}');
                if (++n >= 20) break;
            }
        }
        catch { }
        return n == 0 ? "" : ",\"agents\":[" + sb.ToString() + "]";
    }

    private static bool IsClaudeCode(string name, string path, string desc, string cmd)
    {
        if (cmd.IndexOf("@anthropic-ai/claude-code", StringComparison.OrdinalIgnoreCase) >= 0 ||
            cmd.IndexOf("@anthropic-ai\\claude-code", StringComparison.OrdinalIgnoreCase) >= 0) return true;
        if (!name.Equals("claude.exe", StringComparison.OrdinalIgnoreCase) || cmd.IndexOf("--type=", StringComparison.Ordinal) >= 0) return false;
        if (desc != null && desc.Equals("Claude Code", StringComparison.OrdinalIgnoreCase)) return true;
        return path != null && (path.IndexOf("\\claude-code\\", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                path.IndexOf("\\.local\\bin\\", StringComparison.OrdinalIgnoreCase) >= 0);
    }

    // The extra JSON fields for one process ("" when there's nothing to say). `final` is false while a
    // Claude Code session's project isn't known yet (its transcript may not exist yet), so it's asked again.
    private static string Info(string name, string path, uint pid, out bool final)
    {
        final = true;
        string cmd = CommandLine(pid);
        if (cmd == null) return "";
        var sb = new StringBuilder();
        string type = Arg(cmd, "--type");
        if (type != null)
        {
            string role = type == "renderer" ? (cmd.IndexOf("--extension-process", StringComparison.Ordinal) >= 0 ? "extension" : "renderer")
                : type == "gpu-process" ? "gpu"
                : type == "crashpad-handler" ? "crash reporter"
                : type == "utility" ? Utility(Arg(cmd, "--utility-sub-type"))
                : "helper";
            sb.Append(",\"role\":").Append(Esc(role));
        }
        else if (IsClaudeCode(name, path, Describe(path), cmd))
        {
            string session = Arg(cmd, "--resume");
            if (session == null) session = Arg(cmd, "--session-id");
            if (session != null && !GuidRx.IsMatch(session)) session = null;
            string ver = null;
            if (path != null) { var m = Regex.Match(path, "\\\\claude-code\\\\([0-9][0-9.]*)\\\\", RegexOptions.IgnoreCase); if (m.Success) ver = m.Groups[1].Value; }
            bool app = cmd.IndexOf("--input-format stream-json", StringComparison.Ordinal) >= 0 || cmd.IndexOf("--input-format=stream-json", StringComparison.Ordinal) >= 0;
            string project = Project(session);
            if (session != null && project == null) final = false;
            sb.Append(",\"role\":\"claude code\",\"cc\":{\"from\":").Append(app ? "\"app\"" : "\"terminal\"")
              .Append(",\"model\":").Append(Esc(Arg(cmd, "--model")))
              .Append(",\"session\":").Append(Esc(session))
              .Append(",\"project\":").Append(Esc(project))
              .Append(",\"ver\":").Append(Esc(ver)).Append('}');
        }
        else if (IsEmulator(name))
        {
            string avd = Arg(cmd, "-avd");
            if (avd == null) { var m = Regex.Match(cmd, "(?:^|\\s)@([^\\s\"]+)"); if (m.Success) avd = m.Groups[1].Value; }
            if (avd != null)
            {
                sb.Append(",\"hint\":").Append(Esc(avd));
                int ram = AvdRamMb(avd);
                if (ram > 0) sb.Append(",\"guest\":").Append(ram);
            }
        }
        else
        {
            string hint = Hint(name, cmd);
            if (hint != null) sb.Append(",\"hint\":").Append(Esc(hint));
        }
        if (pid == (uint)System.Diagnostics.Process.GetCurrentProcess().Id) sb.Append(",\"self\":true");
        return sb.ToString();
    }

    /* Android emulators: the AVD a qemu/emulator process runs, and the RAM its config gives the guest.
       That memory is held through the hypervisor, so much of it may not show in the process itself. */
    private static bool IsEmulator(string name)
    {
        return name.StartsWith("qemu-system", StringComparison.OrdinalIgnoreCase) || name.Equals("emulator.exe", StringComparison.OrdinalIgnoreCase);
    }
    private static readonly Dictionary<string, int> avdRam = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
    private static readonly Regex RamRx = new Regex("^\\s*hw\\.ramSize\\s*=\\s*(\\d+)\\s*([MmGg]?)", RegexOptions.Multiline);
    private static int AvdRamMb(string avd)
    {
        int mb;
        if (avdRam.TryGetValue(avd, out mb)) return mb;
        mb = 0;
        try
        {
            var homes = new List<string>();
            string h = Environment.GetEnvironmentVariable("ANDROID_AVD_HOME");
            if (!string.IsNullOrEmpty(h)) homes.Add(h);
            h = Environment.GetEnvironmentVariable("ANDROID_USER_HOME");
            if (!string.IsNullOrEmpty(h)) homes.Add(Path.Combine(h, "avd"));
            homes.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".android", "avd"));
            foreach (string home in homes)
            {
                string cfg = Path.Combine(home, avd + ".avd", "config.ini");
                if (!File.Exists(cfg)) continue;
                var m = RamRx.Match(File.ReadAllText(cfg));
                if (m.Success)
                {
                    mb = int.Parse(m.Groups[1].Value, IC);
                    if (m.Groups[2].Value.Equals("G", StringComparison.OrdinalIgnoreCase)) mb *= 1024;
                }
                break;
            }
        }
        catch { }
        avdRam[avd] = mb;
        return mb;
    }

    /* ---------- Windows memory counters (PDH) ---------- */
    private static IntPtr pdhQ; private static bool pdhTried;
    private static readonly string[] memPaths = {
        "\\Memory\\Pool Paged Resident Bytes", "\\Memory\\Pool Nonpaged Bytes", "\\Memory\\System Driver Resident Bytes",
        "\\Memory\\System Code Resident Bytes", "\\Memory\\System Cache Resident Bytes", "\\Memory\\Modified Page List Bytes",
        "\\Memory\\Standby Cache Normal Priority Bytes", "\\Memory\\Standby Cache Reserve Bytes", "\\Memory\\Standby Cache Core Bytes",
        "\\Memory\\Free & Zero Page List Bytes", "\\Hyper-V Hypervisor Root Partition(_Total)\\Deposited Pages" };
    private static readonly string[] memKeys = { "pagedRes", "nonpaged", "driverRes", "codeRes", "cacheRes", "modified", "standbyN", "standbyR", "standbyC", "freeZero", "hvRoot" };
    private static IntPtr[] memC; private static IntPtr vmAllocC, vmDepC, diskIdleC;
    // CPU and disk activity. Rate counters return nothing on the first sample, then a value every second.
    private static readonly string[] actPaths = {
        "\\Processor(_Total)\\% Interrupt Time", "\\Processor(_Total)\\% DPC Time",
        "\\PhysicalDisk(_Total)\\Disk Read Bytes/sec", "\\PhysicalDisk(_Total)\\Disk Write Bytes/sec",
        "\\PhysicalDisk(_Total)\\Current Disk Queue Length", "\\Memory\\Pages Input/sec", "\\Memory\\Pages Output/sec" };
    private static readonly string[] actKeys = { "interrupt", "dpc", "read", "write", "queue", "pagesIn", "pagesOut" };
    private static IntPtr[] actC;

    private static void PdhInit()
    {
        pdhTried = true;
        if (PdhOpenQueryW(null, IntPtr.Zero, out pdhQ) != 0) { pdhQ = IntPtr.Zero; return; }
        memC = new IntPtr[memPaths.Length];
        for (int i = 0; i < memPaths.Length; i++) { IntPtr c; memC[i] = PdhAddEnglishCounterW(pdhQ, memPaths[i], IntPtr.Zero, out c) == 0 ? c : IntPtr.Zero; }
        IntPtr c2;
        vmAllocC = PdhAddEnglishCounterW(pdhQ, "\\Hyper-V VM Vid Partition(*)\\Physical Pages Allocated", IntPtr.Zero, out c2) == 0 ? c2 : IntPtr.Zero;
        vmDepC = PdhAddEnglishCounterW(pdhQ, "\\Hyper-V Hypervisor Partition(*)\\Deposited Pages", IntPtr.Zero, out c2) == 0 ? c2 : IntPtr.Zero;
        diskIdleC = PdhAddEnglishCounterW(pdhQ, "\\PhysicalDisk(*)\\% Idle Time", IntPtr.Zero, out c2) == 0 ? c2 : IntPtr.Zero;
        actC = new IntPtr[actPaths.Length];
        for (int i = 0; i < actPaths.Length; i++) { IntPtr c; actC[i] = PdhAddEnglishCounterW(pdhQ, actPaths[i], IntPtr.Zero, out c) == 0 ? c : IntPtr.Zero; }
    }
    private static double ReadOne(IntPtr c)
    {
        if (c == IntPtr.Zero) return -1;
        uint type; FMTV v;
        if (PdhGetFormattedCounterValue(c, PDH_FMT, out type, out v) != 0) return -1;
        return (v.CStatus == 0 || v.CStatus == 1) ? v.Value : -1;
    }
    private static Dictionary<string, double> ReadArray(IntPtr c) { return ReadArray(c, true); }
    private static Dictionary<string, double> ReadArray(IntPtr c, bool cutSuffix)
    {
        var d = new Dictionary<string, double>();
        if (c == IntPtr.Zero) return d;
        uint size = 0, count;
        int st = PdhGetFormattedCounterArrayW(c, PDH_FMT, ref size, out count, IntPtr.Zero);
        if (st != unchecked((int)0x800007D2) || size == 0) return d;
        IntPtr buf = Marshal.AllocHGlobal((int)size);
        try
        {
            if (PdhGetFormattedCounterArrayW(c, PDH_FMT, ref size, out count, buf) == 0)
                for (int i = 0; i < count; i++)
                {
                    IntPtr it = IntPtr.Add(buf, i * 24);
                    string n = Marshal.PtrToStringUni(Marshal.ReadIntPtr(it, 0));
                    uint cs = (uint)Marshal.ReadInt32(it, 8);
                    double v = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(it, 16));
                    if (n == null || n == "_Total" || (cs != 0 && cs != 1)) continue;
                    if (cutSuffix) { int colon = n.IndexOf(':'); if (colon > 0) n = n.Substring(0, colon); }
                    d[n] = v;
                }
        }
        finally { Marshal.FreeHGlobal(buf); }
        return d;
    }

    /* ---------- deep scan: shared memory per process ---------- */
    private class Deep { public Dictionary<string, double[]> ByKey = new Dictionary<string, double[]>(); public long At; public int Scanned, Skipped; public long Ms; }
    private static volatile Deep deep;
    private static volatile List<KeyValuePair<string, uint>> targets = new List<KeyValuePair<string, uint>>();
    private static Thread deepThread;
    // When the page or pane last asked for data. With nobody watching for a minute, the shared-memory
    // scan waits, so an unwatched collector costs next to nothing.
    private static long lastAsked;
    private const long IDLE_AFTER_MS = 60000;
    private const int SCAN_EVERY_MS = 60000;

    private static void DeepLoop()
    {
        IntPtr buf = IntPtr.Zero; int cap = 0;
        while (true)
        {
            var list = targets;
            if (list.Count == 0) { Thread.Sleep(500); continue; }
            if ((long)GetTickCount64() - Interlocked.Read(ref lastAsked) > IDLE_AFTER_MS) { Thread.Sleep(1000); continue; }
            try
            {
                var r = new Deep(); var sw = Stopwatch.StartNew();
                foreach (var kv in list)
                {
                    double[] v = ScanOne(kv.Value, ref buf, ref cap);
                    if (v == null) r.Skipped++; else { r.Scanned++; r.ByKey[kv.Key] = v; }
                }
                r.Ms = sw.ElapsedMilliseconds; r.At = UnixMs(DateTime.UtcNow);
                deep = r;
            }
            catch { }
            // Shared memory changes slowly and a scan costs about 0.4 s of CPU, so once a minute is plenty.
            Thread.Sleep(SCAN_EVERY_MS);
        }
    }
    // Returns {private MB, shared MB (counted in full), fair share of shared MB} from the working-set page list.
    private static double[] ScanOne(uint pid, ref IntPtr buf, ref int cap)
    {
        IntPtr h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            int need = Math.Max(cap, 1 << 20);
            bool ok = false;
            for (int tries = 0; tries < 6 && !ok; tries++)
            {
                if (cap < need) { if (buf != IntPtr.Zero) Marshal.FreeHGlobal(buf); buf = Marshal.AllocHGlobal(need); cap = need; }
                if (QueryWorkingSet(h, buf, cap)) { ok = true; break; }
                if (Marshal.GetLastWin32Error() != 24) return null;
                long n = Marshal.ReadInt64(buf);
                need = (int)Math.Min(int.MaxValue - 64, Math.Max((long)cap * 2, 8 + (n + 8192) * 8));
            }
            if (!ok) return null;
            long cnt = Marshal.ReadInt64(buf);
            double priv = 0, sh = 0, fair = 0;
            for (long i = 0; i < cnt; i++)
            {
                long v = Marshal.ReadInt64(buf, checked((int)(8 + i * 8)));
                if (((v >> 8) & 1) == 0) priv++;
                else { sh++; fair += 1.0 / Math.Max(1, (int)((v >> 5) & 7)); }
            }
            return new double[] { priv * PAGE_MB, sh * PAGE_MB, fair * PAGE_MB };
        }
        finally { CloseHandle(h); }
    }

    public static string Sample()
    {
        long now = DateTime.UtcNow.ToFileTimeUtc();
        double dt = prevWall == 0 ? 0 : (now - prevWall) / 1e7;
        int cores = Environment.ProcessorCount;
        var sb = new StringBuilder(160 * 1024);

        var pi = new PERF_INFO();
        pi.cb = (uint)Marshal.SizeOf(typeof(PERF_INFO));
        GetPerformanceInfo(ref pi, pi.cb);
        double pg = (double)(ulong)pi.PageSize;
        ulong kb;
        if (!GetPhysicallyInstalledSystemMemory(out kb)) kb = 0;
        long idle, ker, usr;
        GetSystemTimes(out idle, out ker, out usr);
        double cpu = 0;
        if (prevWall != 0)
        {
            long dI = idle - prevIdle, tot = (ker - prevKernel) + (usr - prevUser);
            if (tot > 0) cpu = Math.Max(0, Math.Min(100, 100.0 * (tot - dI) / tot));
        }
        prevIdle = idle; prevKernel = ker; prevUser = usr;

        sb.Append("{\"host\":").Append(Esc(Environment.MachineName))
          .Append(",\"admin\":").Append(Admin ? "true" : "false")
          .Append(",\"cores\":").Append(cores)
          .Append(",\"uptime\":").Append(N(GetTickCount64() / 1000.0))
          .Append(",\"cpu\":").Append(N(cpu))
          .Append(",\"installed\":").Append(N(kb / 1024.0))
          .Append(",\"total\":").Append(N((ulong)pi.PhysicalTotal * pg / MB))
          .Append(",\"avail\":").Append(N((ulong)pi.PhysicalAvailable * pg / MB))
          .Append(",\"cache\":").Append(N((ulong)pi.SystemCache * pg / MB))
          .Append(",\"commit\":").Append(N((ulong)pi.CommitTotal * pg / MB))
          .Append(",\"commitLimit\":").Append(N((ulong)pi.CommitLimit * pg / MB))
          .Append(",\"kpaged\":").Append(N((ulong)pi.KernelPaged * pg / MB))
          .Append(",\"knonpaged\":").Append(N((ulong)pi.KernelNonpaged * pg / MB))
          .Append(",\"handles\":").Append(pi.HandleCount)
          .Append(",\"threads\":").Append(pi.ThreadCount);

        // Windows' own memory, resident figures
        if (!pdhTried) PdhInit();
        if (pdhQ != IntPtr.Zero && PdhCollectQueryData(pdhQ) == 0)
        {
            sb.Append(",\"km\":{");
            for (int i = 0; i < memKeys.Length; i++)
            {
                double v = ReadOne(memC[i]);
                double mbv = v < 0 ? -1 : (memKeys[i] == "hvRoot" ? v * PAGE_MB : v / MB);
                if (i > 0) sb.Append(',');
                sb.Append('"').Append(memKeys[i]).Append("\":").Append(mbv < 0 ? "null" : N(mbv));
            }
            sb.Append('}');
            var alloc = ReadArray(vmAllocC); var dep = ReadArray(vmDepC);
            sb.Append(",\"vms\":[");
            bool fv = true;
            foreach (var kv in alloc)
            {
                double dv; dep.TryGetValue(kv.Key, out dv);
                if (!fv) sb.Append(',');
                fv = false;
                sb.Append("{\"name\":").Append(Esc(kv.Key)).Append(",\"mb\":").Append(N(kv.Value * PAGE_MB)).Append(",\"deposited\":").Append(N(dv * PAGE_MB)).Append('}');
            }
            sb.Append(']');

            // CPU time spent on hardware interrupts and driver callbacks, which no process is charged for
            var act = new double[actKeys.Length];
            for (int i = 0; i < actKeys.Length; i++) act[i] = ReadOne(actC[i]);
            Func<double, double, string> num = (v, scale) => v < 0 ? "null" : N(v * scale);
            sb.Append(",\"cpux\":{\"interrupt\":").Append(num(act[0], 1)).Append(",\"dpc\":").Append(num(act[1], 1)).Append('}');
            // Disk: busy time per physical disk, throughput, queue, and page-file traffic (pages are 4 KB)
            sb.Append(",\"disk\":{\"read\":").Append(num(act[2], 1 / MB)).Append(",\"write\":").Append(num(act[3], 1 / MB))
              .Append(",\"queue\":").Append(num(act[4], 1)).Append(",\"pagesIn\":").Append(num(act[5], PAGE_MB)).Append(",\"pagesOut\":").Append(num(act[6], PAGE_MB))
              .Append(",\"disks\":[");
            bool fd = true;
            foreach (var kv in ReadArray(diskIdleC, false))
            {
                if (!fd) sb.Append(',');
                fd = false;
                sb.Append("{\"name\":").Append(Esc(kv.Key)).Append(",\"active\":").Append(N(Math.Max(0, Math.Min(100, 100 - kv.Value)))).Append('}');
            }
            sb.Append("]}");
        }
        var dp = deep;
        if (dp != null)
            sb.Append(",\"deep\":{\"at\":").Append(dp.At).Append(",\"scanned\":").Append(dp.Scanned)
              .Append(",\"skipped\":").Append(dp.Skipped).Append(",\"ms\":").Append(dp.Ms).Append('}');
        sb.Append(",\"procs\":[");

        // One call returns every process (services included) without opening any of them,
        // the same source Task Manager uses. Offsets are the x64 SYSTEM_PROCESS_INFORMATION layout.
        var next = new Dictionary<string, long[]>();
        var nextPath = new Dictionary<string, string>();
        var nextInfo = new Dictionary<string, string>();
        var nextTargets = new List<KeyValuePair<string, uint>>();
        bool first = true;
        int len = bufLen;
        IntPtr buf = IntPtr.Zero;
        try
        {
            while (true)
            {
                buf = Marshal.AllocHGlobal(len);
                int ret; int status = NtQuerySystemInformation(5, buf, len, out ret);
                if (status == 0) break;
                Marshal.FreeHGlobal(buf); buf = IntPtr.Zero;
                if (status != unchecked((int)0xC0000004)) throw new InvalidOperationException("NtQuerySystemInformation failed: 0x" + status.ToString("X8"));
                len = Math.Max(len * 2, ret + 65536);
            }
            bufLen = len;
            int off = 0;
            while (true)
            {
                IntPtr p = IntPtr.Add(buf, off);
                int nextOff = Marshal.ReadInt32(p, 0);
                long privWs = Marshal.ReadInt64(p, 8);
                long created = Marshal.ReadInt64(p, 32);
                long user = Marshal.ReadInt64(p, 40);
                long kern = Marshal.ReadInt64(p, 48);
                ushort nameLen = (ushort)Marshal.ReadInt16(p, 56);
                IntPtr nameBuf = Marshal.ReadIntPtr(p, 64);
                long pid = Marshal.ReadIntPtr(p, 80).ToInt64();
                long ppid = Marshal.ReadIntPtr(p, 88).ToInt64();
                long ws = Marshal.ReadInt64(p, 144);
                long commit = Marshal.ReadInt64(p, 200);
                long io = Marshal.ReadInt64(p, 232) + Marshal.ReadInt64(p, 240);
                string name = pid == 0 ? "Idle" : (nameBuf != IntPtr.Zero && nameLen > 0 ? Marshal.PtrToStringUni(nameBuf, nameLen / 2) : (pid == 4 ? "System" : "pid " + pid));

                if (pid != 0)
                {
                    string key = pid.ToString(IC) + ":" + created.ToString(IC);
                    long cpuT = user + kern;
                    double pcpu = 0, pio = 0;
                    long[] pv;
                    if (dt > 0 && prev.TryGetValue(key, out pv))
                    {
                        pcpu = Math.Max(0, (cpuT - pv[0]) / 1e7 / dt / cores * 100.0);
                        pio = Math.Max(0, (io - pv[1]) / dt / MB);
                    }
                    next[key] = new long[] { cpuT, io };
                    if (pid != 4) nextTargets.Add(new KeyValuePair<string, uint>(key, (uint)pid));

                    string path;
                    if (!pathCache.TryGetValue(key, out path))
                    {
                        path = null;
                        IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, (uint)pid);
                        if (h != IntPtr.Zero)
                        {
                            var nb = new StringBuilder(1024); uint sz = 1024;
                            if (QueryFullProcessImageNameW(h, 0, nb, ref sz)) path = nb.ToString();
                            CloseHandle(h);
                        }
                    }
                    nextPath[key] = path;
                    string info;
                    if (!infoCache.TryGetValue(key, out info))
                    {
                        bool final = true;
                        info = pid == 4 ? "" : Info(name, path, (uint)pid, out final);
                        if (final) nextInfo[key] = info;
                    }
                    else nextInfo[key] = info;
                    long startMs = created > 0 ? UnixMs(DateTime.FromFileTimeUtc(created)) : 0;
                    double[] dv = null;
                    if (dp != null) dp.ByKey.TryGetValue(key, out dv);

                    if (!first) sb.Append(',');
                    first = false;
                    sb.Append("{\"pid\":").Append(pid)
                      .Append(",\"ppid\":").Append(ppid)
                      .Append(",\"name\":").Append(Esc(name))
                      .Append(",\"desc\":").Append(Esc(Describe(path)))
                      .Append(",\"mem\":").Append(N(privWs / MB))
                      .Append(",\"ws\":").Append(N(ws / MB))
                      .Append(",\"commit\":").Append(N(commit / MB))
                      .Append(",\"shared\":").Append(dv == null ? "null" : N(dv[2]))
                      .Append(",\"cpu\":").Append(N(pcpu))
                      .Append(",\"io\":").Append(N(pio))
                      .Append(",\"start\":").Append(startMs)
                      .Append(info)
                      .Append(info.IndexOf("\"role\":\"claude code\"", StringComparison.Ordinal) >= 0 ? Agents(info) : "")
                      .Append('}');
                }
                if (nextOff == 0) break;
                off += nextOff;
            }
        }
        finally { if (buf != IntPtr.Zero) Marshal.FreeHGlobal(buf); }
        sb.Append("]}");
        prev = next;
        pathCache = nextPath;
        infoCache = nextInfo;
        targets = nextTargets;
        prevWall = now;
        Interlocked.Exchange(ref lastAsked, (long)GetTickCount64());
        if (deepThread == null)
        {
            deepThread = new Thread(DeepLoop) { IsBackground = true, Priority = ThreadPriority.BelowNormal, Name = "LavaDeepScan" };
            deepThread.Start();
        }
        return sb.ToString();
    }
}
'@

if (-not ('LavaProbe' -as [type])) { Add-Type -TypeDefinition $probe -Language CSharp }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
[LavaProbe]::Admin = $isAdmin

$page = Join-Path $PSScriptRoot 'system-alloc.html'
if (-not (Test-Path $page)) { throw "Can't find system-alloc.html next to this script ($page)." }

$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
[void][LavaProbe]::Sample()   # first sample primes the CPU and I/O deltas and starts the shared-memory scan
Write-Host "System Allocation is live at http://localhost:$Port/  (press Ctrl+C to stop)"
if ($isAdmin) { Write-Host 'Admin mode is on: shared memory is measured for every process.' }
else { Write-Host 'Admin mode is off: shared memory is measured for your own apps only. Run from an admin PowerShell to include services.' }

try {
    while ($listener.IsListening) {
        $task = $listener.GetContextAsync()
        while (-not $task.AsyncWaitHandle.WaitOne(250)) { }
        $ctx = $task.GetAwaiter().GetResult()
        $req = $ctx.Request
        $res = $ctx.Response
        try {
            if ($req.Headers['Host'] -ne "localhost:$Port") {
                $res.StatusCode = 403
                $bytes = [Text.Encoding]::UTF8.GetBytes('Forbidden')
            }
            elseif ($req.Url.AbsolutePath -eq '/') {
                $bytes = [IO.File]::ReadAllBytes($page)
                $res.ContentType = 'text/html; charset=utf-8'
                $res.Headers['Cache-Control'] = 'no-store'
            }
            elseif ($req.Url.AbsolutePath -eq '/api/stats') {
                $bytes = [Text.Encoding]::UTF8.GetBytes([LavaProbe]::Sample())
                $res.ContentType = 'application/json; charset=utf-8'
                $res.Headers['Cache-Control'] = 'no-store'
            }
            else {
                $res.StatusCode = 404
                $bytes = [Text.Encoding]::UTF8.GetBytes('Not found')
            }
            $res.ContentLength64 = $bytes.Length
            $res.OutputStream.Write($bytes, 0, $bytes.Length)
        }
        catch { Write-Warning $_ }
        finally { $res.Close() }
    }
}
finally {
    $listener.Stop()
    $listener.Close()
}
