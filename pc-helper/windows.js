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
};

export function keyFor(name) {
  return KEYS[String(name || "").trim().toLowerCase()] ?? null;
}

export const DEFAULT_APPS = ["notepad", "calc", "msedge", "chrome", "firefox", "explorer", "winword", "excel", "powerpnt", "code", "spotify"];

/** The name to start, if the owner listed it; shells and paths are never on the list. */
export function allowedApp(requested, list = DEFAULT_APPS) {
  const name = String(requested || "").trim().toLowerCase().replace(/\.exe$/, "");
  return list.includes(name) ? name : null;
}

const TERMINAL_OR_SECRET = /power\s*shell|command prompt|\bcmd\b|windows terminal|\bwsl\b|\bbash\b|ubuntu|\bterminal\b|bitwarden|1password|lastpass|keepass|dashlane/i;

/** Titles she will not act in, whatever she was asked: a shell, a password manager, a bank. */
export function foregroundBlocked(title, bankingCheck) {
  const text = String(title || "");
  return TERMINAL_OR_SECRET.test(text) || bankingCheck(text);
}

function ps(script, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
      env: { ...process.env, ...env },
      windowsHide: true,
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(`powershell exited ${code}`))));
  });
}

const USER32 = `Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class W {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, UIntPtr e);
}
"@`;

export function createWindowsExec({ apps = DEFAULT_APPS } = {}) {
  const sendKeys = (keys) =>
    ps("Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait($env:SPECTRA_KEYS)", { SPECTRA_KEYS: keys });
  return {
    async foreground() {
      return ps(`${USER32}\n$sb = New-Object System.Text.StringBuilder 256; [void][W]::GetWindowText([W]::GetForegroundWindow(), $sb, 256); $sb.ToString()`);
    },
    async open_app(step) {
      const name = allowedApp(step.app, apps);
      if (!name) throw new Error("not on the list");
      await ps("Start-Process -FilePath $env:SPECTRA_APP", { SPECTRA_APP: name });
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
      await ps(`${USER32}\n[void][W]::SetCursorPos([int]$env:SPECTRA_X, [int]$env:SPECTRA_Y); [W]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [W]::mouse_event(4,0,0,0,[UIntPtr]::Zero)`, {
        SPECTRA_X: String(Math.round(step.x)),
        SPECTRA_Y: String(Math.round(step.y)),
      });
    },
    async scroll(step) {
      const delta = String(step.text || "").toLowerCase() === "up" ? 360 : -360;
      await ps(`${USER32}\n[W]::mouse_event(0x800,0,0,[int]$env:SPECTRA_DELTA,[UIntPtr]::Zero)`, { SPECTRA_DELTA: String(delta) });
    },
  };
}
