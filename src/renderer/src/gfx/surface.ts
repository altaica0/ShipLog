import type { Lut } from './palette'
import { SLOT_OUTLINE, spriteRim, type ShadowSprite, type Sprite } from './voxel'

/** A plain grid of packed pixels. In the app it is a view straight onto the canvas's ImageData. */
export class Surface {
  readonly px: Uint32Array

  constructor(
    readonly w: number,
    readonly h: number,
    px?: Uint32Array,
  ) {
    this.px = px ?? new Uint32Array(w * h)
  }

  fill(c: number): void {
    this.px.fill(c)
  }

  set(x: number, y: number, c: number): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return
    this.px[y * this.w + x] = c
  }

  get(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0
    return this.px[y * this.w + x]
  }

  hline(x: number, y: number, len: number, c: number): void {
    if (y < 0 || y >= this.h) return
    const x0 = Math.max(0, x)
    const x1 = Math.min(this.w, x + len)
    for (let i = x0; i < x1; i++) this.px[y * this.w + i] = c
  }

  rect(x: number, y: number, w: number, h: number, c: number): void {
    const y0 = Math.max(0, y)
    const y1 = Math.min(this.h, y + h)
    for (let yy = y0; yy < y1; yy++) this.hline(x, yy, w, c)
  }
}

/** Mixes a packed colour toward another by a fixed amount: one flat step darker, never a gradient. */
export function shade(c: number, toward: number, amount: number): number {
  const inv = 1 - amount
  const r = ((c & 255) * inv + (toward & 255) * amount) | 0
  const g = (((c >> 8) & 255) * inv + ((toward >> 8) & 255) * amount) | 0
  const b = (((c >> 16) & 255) * inv + ((toward >> 16) & 255) * amount) | 0
  return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0
}

export interface DrawOptions {
  /** Hide everything below this height (the waterline). Leave out to draw the whole sprite. */
  clipBelow?: number
  /** Colour for the part hidden under the water, to show a sunken shape. Leave out to draw nothing there. */
  sunk?: number
  /** Colour for the one row of pixels just under the surface: the line of foam where a hull meets the water. */
  waterline?: number
  /** Replaces the colour of the outer outline, e.g. gold for the selected vessel. */
  outline?: number
}

/** Draws a sprite with its origin at (x, y), colouring it through a palette table. */
export function drawSprite(s: Surface, sp: Sprite, x: number, y: number, lut: Lut, opts: DrawOptions = {}): void {
  const left = x - sp.ox
  const top = y - sp.oy
  if (left >= s.w || top >= s.h || left + sp.w <= 0 || top + sp.h <= 0) return
  const clip = opts.clipBelow ?? -1000
  const sunk = opts.sunk
  const waterline = opts.waterline
  const outline = opts.outline
  const rim = outline !== undefined ? spriteRim(sp) : undefined
  const x0 = Math.max(0, -left)
  const x1 = Math.min(sp.w, s.w - left)
  const y0 = Math.max(0, -top)
  const y1 = Math.min(sp.h, s.h - top)
  for (let yy = y0; yy < y1; yy++) {
    let src = yy * sp.w + x0
    let dst = (top + yy) * s.w + left + x0
    for (let xx = x0; xx < x1; xx++, src++, dst++) {
      const slot = sp.slot[src]
      if (!slot) continue
      if (sp.z[src] < clip) {
        if (slot === SLOT_OUTLINE) continue
        if (waterline !== undefined && sp.z[src] === clip - 1) s.px[dst] = waterline
        else if (sunk !== undefined) s.px[dst] = sunk
        continue
      }
      s.px[dst] = rim && rim[src] ? outline! : lut[slot]
    }
  }
}

/** Darkens the sea (or anything else) under a shadow shape by one flat step. */
export function drawShadow(s: Surface, sh: ShadowSprite, x: number, y: number, toward: number, amount: number): void {
  const left = x - sh.ox
  const top = y - sh.oy
  if (left >= s.w || top >= s.h || left + sh.w <= 0 || top + sh.h <= 0) return
  const x0 = Math.max(0, -left)
  const x1 = Math.min(sh.w, s.w - left)
  const y0 = Math.max(0, -top)
  const y1 = Math.min(sh.h, s.h - top)
  for (let yy = y0; yy < y1; yy++) {
    let src = yy * sh.w + x0
    let dst = (top + yy) * s.w + left + x0
    for (let xx = x0; xx < x1; xx++, src++, dst++) {
      if (sh.mask[src]) s.px[dst] = shade(s.px[dst], toward, amount)
    }
  }
}
