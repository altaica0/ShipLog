/** Colour helpers for the pixel renderer. Everything on the sea canvas is drawn from flat, opaque colours. */

export type RGB = readonly [number, number, number]

/** Four flat tones of one material, darkest first: shade, mid, light, highlight. */
export type Ramp = readonly [RGB, RGB, RGB, RGB]

/** Packs a colour the way a little-endian Uint32Array view of ImageData expects it (ABGR). */
export function pack(c: RGB): number {
  return ((255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0
}

export function css(c: RGB): string {
  return `rgb(${c[0]},${c[1]},${c[2]})`
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ]
}

function toHsl(c: RGB): [number, number, number] {
  const r = c[0] / 255
  const g = c[1] / 255
  const b = c[2] / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  let h: number
  if (max === r) h = ((g - b) / d + 6) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h * 60, s, l]
}

function fromHsl(h: number, s: number, l: number): RGB {
  const hh = (((h % 360) + 360) % 360) / 60
  const c = (1 - Math.abs(2 * l - 1)) * Math.min(1, Math.max(0, s))
  const x = c * (1 - Math.abs((hh % 2) - 1))
  const m = l - c / 2
  const [r, g, b] =
    hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x]
  const to = (v: number) => Math.max(0, Math.min(255, Math.round((v + m) * 255)))
  return [to(r), to(g), to(b)]
}

/** Moves a hue toward a target hue by at most `amount` degrees, the short way round. */
function hueToward(h: number, target: number, amount: number): number {
  const diff = ((target - h + 540) % 360) - 180
  return h + Math.max(-amount, Math.min(amount, diff))
}

/**
 * Builds a four-tone ramp around one base colour the way a pixel artist would: shadows cool off
 * toward blue-violet and deepen, highlights warm toward yellow and wash out.
 */
export function rampFrom(base: RGB): Ramp {
  const [h, s, l] = toHsl(base)
  return [
    fromHsl(hueToward(h, 255, 22), Math.min(1, s * 1.08), l * 0.56),
    fromHsl(hueToward(h, 255, 9), s, l * 0.8),
    base,
    fromHsl(hueToward(h, 52, 12), s * 0.92, l + (1 - l) * 0.36),
  ]
}

/** A weathered version of a colour: mostly grey, pulled toward a tint. Used for abandoned vessels. */
export function weather(c: RGB, tint: RGB, amount: number): RGB {
  const grey = c[0] * 0.3 + c[1] * 0.5 + c[2] * 0.2
  const g: RGB = [grey, grey, grey]
  return mix(mix(c, g, 0.55), tint, amount)
}
