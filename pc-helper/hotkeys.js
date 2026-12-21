/**
 * Which key combinations she may press, as Windows virtual-key codes.
 *
 * The old list held a dozen fixed names. Skydive lets the model press any shortcut; that is what makes window
 * management (win+up to maximise, win+d for the desktop), screenshots (printscreen, win+printscreen) and most program
 * shortcuts possible. The rule here is open for ordinary shortcuts and closed for the ones that reach the system:
 * the Run box, the lock screen, the task manager, ctrl+alt+anything and every other win+ combination not listed.
 * Combinations that close or quit something are allowed but ask every time, even in auto mode (see hotkeyRisk).
 */

const MODIFIERS = { ctrl: 0x11, shift: 0x10, alt: 0x12, win: 0x5b };

const NAMED = {
  enter: 0x0d, return: 0x0d, tab: 0x09, esc: 0x1b, escape: 0x1b, space: 0x20, backspace: 0x08, delete: 0x2e, del: 0x2e,
  insert: 0x2d, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  printscreen: 0x2c, prtsc: 0x2c,
};

// A win+ combination is allowed only from this list: window management, the desktop, screenshots, the file manager.
const WIN_ALLOWED = new Set(["up", "down", "left", "right", "d", "m", "e", "tab", "shift+s", "printscreen", "shift+left", "shift+right", "shift+m", "v"]);

// Never pressed, in any mode: ways to lock, switch user, open a shell or reach the system's security screens.
const BLOCKED = new Set(["ctrl+shift+esc", "ctrl+esc", "alt+esc", "ctrl+alt+delete", "ctrl+alt+del", "alt+shift+tab+tab"]);

// Closing or quitting: allowed, but a person's yes is needed each time.
const CLOSES = new Set(["alt+f4", "ctrl+w", "ctrl+shift+w", "ctrl+q", "ctrl+f4", "ctrl+shift+q"]);

function keyCodeFor(part) {
  if (part in NAMED) return NAMED[part];
  if (/^[a-z]$/.test(part)) return part.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(part)) return part.charCodeAt(0);
  const fn = /^f([1-9]|1[0-2])$/.exec(part);
  if (fn) return 0x70 + Number(fn[1]) - 1;
  return null;
}

const normalise = (name) => String(name ?? "").trim().toLowerCase().replace(/\s+/g, "");

/** The key codes to press, in order, or null when this combination is not allowed. */
export function parseHotkey(name) {
  const text = normalise(name);
  if (!text || text.length > 40 || BLOCKED.has(text)) return null;
  const parts = text.split("+");
  if (parts.some((part) => part === "")) return null;
  const key = parts.at(-1);
  const modifiers = parts.slice(0, -1);
  if (modifiers.length > 3 || new Set(modifiers).size !== modifiers.length) return null;
  if (modifiers.some((part) => !(part in MODIFIERS))) return null;
  // One key that is not a modifier, last: "ctrl" alone, or "ctrl+shift", is not a shortcut.
  const keyCode = keyCodeFor(key);
  if (keyCode === null) return null;
  // ctrl+alt+anything is how AltGr, the secure attention sequence and many system hotkeys are reached.
  if (modifiers.includes("ctrl") && modifiers.includes("alt")) return null;
  if (modifiers.includes("win")) {
    const rest = [...modifiers.filter((part) => part !== "win"), key].sort().join("+");
    const asWritten = [...modifiers.filter((part) => part !== "win"), key].join("+");
    if (!(WIN_ALLOWED.has(asWritten) || WIN_ALLOWED.has(rest))) return null;
  }
  return [...modifiers.map((part) => MODIFIERS[part]), keyCode];
}

export const isAllowedHotkey = (name) => parseHotkey(name) !== null;

/** Closing a window or quitting a program goes in the existing risk bucket that always asks, even in auto mode. */
export function hotkeyRisk(name) {
  return CLOSES.has(normalise(name)) ? "change_settings" : null;
}
