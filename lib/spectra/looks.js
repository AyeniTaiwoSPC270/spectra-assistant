export const LOOKS = 5;

/** A teammate's blob shape and hue, stable for a name so dropping one never shifts the others. */
export function defaultLook(name) {
  let hash = 0;
  for (const char of String(name)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return { shape: hash % LOOKS, hue: Math.floor(hash / LOOKS) % LOOKS };
}
