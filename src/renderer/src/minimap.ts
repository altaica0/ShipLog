import type { Project, XY } from '../../shared/types'
import { shipTraits } from './seaEngine'
import { pack } from './gfx/color'
import { ISLANDS, shoreDistance } from './gfx/islands'
import { ACCENTS, INK, SEA } from './gfx/palette'
import { BAND, seaBand } from './gfx/sea'
import { Surface } from './gfx/surface'

/**
 * The small chart in the corner: the same sea, islands and colours as the big one, with a dot for
 * every vessel and a frame showing what the window is looking at.
 */

export interface MinimapBounds {
  minX: number
  minY: number
  spanX: number
  spanY: number
}

const C = {
  ink: pack(INK),
  sand: pack([240, 220, 164]),
  grass: pack([112, 172, 80]),
  frame: pack([251, 244, 220]),
  white: pack([255, 255, 246]),
  red: pack([222, 72, 60]),
  wreck: pack(SEA.shadow),
}

export class Minimap {
  private key = ''
  private chart: Uint32Array | null = null
  private img: ImageData | null = null
  private surface: Surface | null = null

  /** Draws the chart and returns the stretch of world it covers, for turning clicks back into places. */
  draw(
    ctx: CanvasRenderingContext2D,
    ships: readonly { project: Project; pos: XY }[],
    moorings: readonly XY[],
    view: { x: number; y: number; w: number; h: number },
    selectedId: string | null,
  ): MinimapBounds {
    const mw = ctx.canvas.width
    const mh = ctx.canvas.height

    // Framed on where vessels are moored (not where they have sailed to), so the chart holds still.
    let minX = -150
    let maxX = 150
    let minY = -90
    let maxY = 90
    for (const p of moorings) {
      minX = Math.min(minX, p.x - 70)
      maxX = Math.max(maxX, p.x + 70)
      minY = Math.min(minY, p.y - 60)
      maxY = Math.max(maxY, p.y + 50)
    }
    for (const isl of ISLANDS) {
      minX = Math.min(minX, isl.wx - isl.r * 2)
      maxX = Math.max(maxX, isl.wx + isl.r * 2)
      minY = Math.min(minY, isl.wy - isl.r * 1.4)
      maxY = Math.max(maxY, isl.wy + isl.r * 1.4)
    }
    let spanX = maxX - minX
    let spanY = maxY - minY
    if (spanX / spanY < mw / mh) {
      const next = (spanY * mw) / mh
      minX -= (next - spanX) / 2
      spanX = next
    } else {
      const next = (spanX * mh) / mw
      minY -= (next - spanY) / 2
      spanY = next
    }
    const toX = (x: number): number => Math.floor(((x - minX) / spanX) * mw)
    const toY = (y: number): number => Math.floor(((y - minY) / spanY) * mh)

    if (!this.img || !this.surface || this.img.width !== mw || this.img.height !== mh) {
      this.img = new ImageData(mw, mh)
      this.surface = new Surface(mw, mh, new Uint32Array(this.img.data.buffer))
      this.key = ''
    }
    const s = this.surface

    // The sea and islands only change when the chart is reframed, so that layer is kept.
    const key = `${minX}|${minY}|${spanX}|${spanY}`
    if (key !== this.key || !this.chart) {
      this.key = key
      const chart = new Uint32Array(mw * mh)
      for (let y = 0; y < mh; y++) {
        for (let x = 0; x < mw; x++) {
          const wx = minX + ((x + 0.5) / mw) * spanX
          const wy = minY + ((y + 0.5) / mh) * spanY
          let c = BAND[seaBand(wx, wy)]
          for (const isl of ISLANDS) {
            const d = shoreDistance(isl, wx, wy)
            if (d < 0) c = d < -6 ? C.grass : C.sand
          }
          chart[y * mw + x] = c
        }
      }
      this.chart = chart
    }
    s.px.set(this.chart)

    for (const { project: p, pos } of ships) {
      const x = toX(pos.x)
      const y = toY(pos.y)
      const size = p.stage === 'shipped' ? 3 : 2
      const c =
        p.id === selectedId
          ? C.white
          : p.status === 'blocked'
            ? C.red
            : p.status === 'dropped'
              ? C.wreck
              : pack(ACCENTS[shipTraits(p.id).accent])
      s.rect(x - 1, y - 1, size + 2, size + 2, C.ink)
      s.rect(x, y, size, size, c)
    }

    // The window's frame, kept inside the chart so it never disappears off the edge.
    const fx0 = Math.max(0, Math.min(mw - 3, toX(view.x)))
    const fy0 = Math.max(0, Math.min(mh - 3, toY(view.y)))
    const fx1 = Math.max(fx0 + 2, Math.min(mw - 1, toX(view.x + view.w)))
    const fy1 = Math.max(fy0 + 2, Math.min(mh - 1, toY(view.y + view.h)))
    s.hline(fx0, fy0, fx1 - fx0 + 1, C.frame)
    s.hline(fx0, fy1, fx1 - fx0 + 1, C.frame)
    for (let y = fy0; y <= fy1; y++) {
      s.set(fx0, y, C.frame)
      s.set(fx1, y, C.frame)
    }

    ctx.putImageData(this.img, 0, 0)
    return { minX, minY, spanX, spanY }
  }
}
