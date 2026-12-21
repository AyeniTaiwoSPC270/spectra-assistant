import { spawn } from "node:child_process";

/**
 * The Windows half of the helper: opening an app from the owner's list, typing, a short list of named
 * keys, clicking and scrolling, and reading the title of the window in front. Anything the owner typed or
 * asked for travels in an environment variable, never inside the script text, so it cannot be read as code.
 */

const SENDKEYS_SPECIAL = /[+^%~(){}[\]]/g;

export function escapeSendKeys(text) {
  return String(text).replace(/\r?\n/g, "\u0000ENTER\u0000").replace(SENDKEYS_SPECIAL, (ch) => `{${ch}}`).replace(/\u0000ENTER\u0000/g, "{ENTER}");
}

const KEYS = {
  enter: "{ENTER}", tab: "{TAB}", esc: "{ESC}", escape: "{ESC}", up: "{UP}", down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}",
  backspace: "{BACKSPACE}", delete: "{DELETE}", home: "{HOME}", end: "{END}", pageup: "{PGUP}", pagedown: "{PGDN}",
  "ctrl+a": "^a", "ctrl+c": "^c", "ctrl+v": "^v", "ctrl+x": "^x", "ctrl+z": "^z", "ctrl+s": "^s", "ctrl+f": "^f", "alt+tab": "%{TAB}",
  // Browser and window navigation: the way a person goes to an address or searches, without hunting for the box.
  "ctrl+l": "^l", "ctrl+t": "^t", "ctrl+n": "^n", "ctrl+r": "^r", "ctrl+tab": "^{TAB}", f5: "{F5}", f6: "{F6}", "alt+left": "%{LEFT}", "alt+right": "%{RIGHT}",
};

export function keyFor(name) {
  return KEYS[String(name || "").trim().toLowerCase()] ?? null;
}

export const DEFAULT_APPS = ["notepad", "calc", "msedge", "chrome", "firefox", "explorer", "winword", "excel", "powerpnt", "code", "spotify", "mspaint", "snippingtool"];

// What people (and the vision model) call a program, mapped to the program name on the list. Shells are never here.
const APP_ALIASES = {
  "google chrome": "chrome",
  "chrome browser": "chrome",
  "microsoft edge": "msedge",
  edge: "msedge",
  word: "winword",
  "microsoft word": "winword",
  "ms word": "winword",
  "microsoft excel": "excel",
  powerpoint: "powerpnt",
  "power point": "powerpnt",
  "microsoft powerpoint": "powerpnt",
  "visual studio code": "code",
  "vs code": "code",
  vscode: "code",
  "file explorer": "explorer",
  "windows explorer": "explorer",
  calculator: "calc",
  "windows calculator": "calc",
  "mozilla firefox": "firefox",
  paint: "mspaint",
  "ms paint": "mspaint",
  "microsoft paint": "mspaint",
  "snipping tool": "snippingtool",
  "snip and sketch": "snippingtool",
};

/** The name to start, if the owner listed it; shells and paths are never on the list. */
export function allowedApp(requested, list = DEFAULT_APPS) {
  const typed = String(requested || "").trim().toLowerCase().replace(/\.exe$/, "");
  const name = Object.hasOwn(APP_ALIASES, typed) ? APP_ALIASES[typed] : typed;
  return list.includes(name) ? name : null;
}

const TERMINAL_OR_SECRET = /power\s*shell|command prompt|\bcmd\b|windows terminal|\bwsl\b|\bbash\b|ubuntu|\bterminal\b|bitwarden|1password|lastpass|keepass|dashlane/i;

/** Titles she will not act in, whatever she was asked: a shell, a password manager, a bank. */
export function foregroundBlocked(title, bankingCheck) {
  const text = String(title || "");
  return TERMINAL_OR_SECRET.test(text) || bankingCheck(text);
}

/** How long one PowerShell call may run before it is killed: under the server's 20 s job timeout. */
export const PS_TIMEOUT_MS = 30_000;
/** PowerShell 5.1 writes in the OEM code page; this makes non-ASCII window titles come back whole. */
export const UTF8_PREFIX = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ";

/**
 * Runs PowerShell scripts and keeps hold of every child still running, so a hung call is killed after
 * timeoutMs and killAll() can end them all when the session stops: nothing clicks or types afterwards.
 */
export function createPs({ spawnImpl = spawn, timeoutMs = PS_TIMEOUT_MS } = {}) {
  const running = new Set();
  const run = (script, env = {}) =>
    new Promise((resolve, reject) => {
      const child = spawnImpl("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `${UTF8_PREFIX}${script}`], {
        env: { ...process.env, ...env },
        windowsHide: true,
      });
      running.add(child);
      let out = "";
      let settled = false;
      const settle = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        running.delete(child);
        if (error) reject(error);
        else resolve(value);
      };
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Already gone.
        }
        settle(new Error("powershell timed out"));
      }, timeoutMs);
      timer.unref?.();
      child.stdout.on("data", (chunk) => (out += chunk));
      child.on("error", (error) => settle(error));
      child.on("close", (code) => (code === 0 ? settle(null, out.trim()) : settle(new Error(`powershell exited ${code}`))));
    });
  const killAll = () => {
    for (const child of running) {
      try {
        child.kill();
      } catch {
        // Already gone.
      }
    }
  };
  return { run, killAll };
}

const USER32 = `Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class W {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@`;

const CAPTURE = `Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System.Runtime.InteropServices;
public class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[void][D]::SetProcessDPIAware()
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$w = [Math]::Min(1280, $b.Width); $h = [int]($b.Height * $w / $b.Width)
$small = New-Object System.Drawing.Bitmap $bmp, $w, $h
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }
$params = New-Object System.Drawing.Imaging.EncoderParameters 1
$params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]60)
$ms = New-Object System.IO.MemoryStream
$small.Save($ms, $codec, $params)
"$w $h $($b.Width) $($b.Height) " + [Convert]::ToBase64String($ms.ToArray())`;

const IDLE = `Add-Type @"
using System; using System.Runtime.InteropServices;
public class I {
  [StructLayout(LayoutKind.Sequential)] public struct LII { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LII p);
  public static uint Idle() { LII l = new LII(); l.cbSize = (uint)Marshal.SizeOf(l); GetLastInputInfo(ref l); return (uint)Environment.TickCount - l.dwTime; }
}
"@
[I]::Idle()`;

/** "1280 720 2560 1440 <base64>" from the capture script: the picture's size, the screen's size, the JPEG. */
export function parseCapture(line) {
  const match = /^(\d+) (\d+) (\d+) (\d+) ([A-Za-z0-9+/=]+)$/.exec(String(line).trim());
  if (!match) throw new Error("bad capture");
  const [, width, height, screenWidth, screenHeight, jpeg] = match;
  return { jpeg, width: Number(width), height: Number(height), screen: { width: Number(screenWidth), height: Number(screenHeight) } };
}

export function createWindowsExec({ apps = DEFAULT_APPS, run: givenRun = null, spawnImpl, timeoutMs } = {}) {
  const runner = givenRun ? { run: givenRun, killAll: () => givenRun.killAll?.() } : createPs({ spawnImpl, timeoutMs });
  const { run } = runner;
  const sendKeys = (keys) =>
    run("Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait($env:SPECTRA_KEYS)", { SPECTRA_KEYS: keys });
  return {
    /** Ends every PowerShell call still running; the helper calls it when a session stops. */
    killAll: runner.killAll,
    async foreground() {
      return run(`${USER32}\n$sb = New-Object System.Text.StringBuilder 256; [void][W]::GetWindowText([W]::GetForegroundWindow(), $sb, 256); $sb.ToString()`);
    },
    async screenshot() {
      return parseCapture(await run(CAPTURE));
    },
    async idleMs() {
      const idle = Number(await run(IDLE));
      if (!Number.isFinite(idle)) throw new Error("bad idle");
      return idle;
    },
    async open_app(step) {
      const name = allowedApp(step.app, apps);
      if (!name) throw Object.assign(new Error("not on the list"), { code: "APP_NOT_ALLOWED" });
      await run("Start-Process -FilePath $env:SPECTRA_APP", { SPECTRA_APP: name });
    },
    async type(step) {
      await sendKeys(escapeSendKeys(step.text ?? ""));
    },
    async key(step) {
      const keys = keyFor(step.text);
      if (!keys) throw new Error("key not allowed");
      await sendKeys(keys);
    },
    async click(step) {
      if (!Number.isFinite(step.x) || !Number.isFinite(step.y)) throw new Error("no position");
      await run(`${USER32}\n[void][W]::SetProcessDPIAware(); [void][W]::SetCursorPos([int]$env:SPECTRA_X, [int]$env:SPECTRA_Y); [W]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [W]::mouse_event(4,0,0,0,[UIntPtr]::Zero)`, {
        SPECTRA_X: String(Math.round(step.x)),
        SPECTRA_Y: String(Math.round(step.y)),
      });
    },
    async scroll(step) {
      const delta = String(step.text || "").toLowerCase() === "up" ? 360 : -360;
      await run(`${USER32}\n[W]::mouse_event(0x800,0,0,[int]$env:SPECTRA_DELTA,[UIntPtr]::Zero)`, { SPECTRA_DELTA: String(delta) });
    },
  };
}
