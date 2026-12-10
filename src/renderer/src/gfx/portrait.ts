import type { Stage, Status } from '../../../shared/types'
import { pack } from './color'
import { liveryLut, SEA, type Livery } from './palette'
import { vesselModel, WRECK_POSE } from './ships'
import { drawShadow, drawSprite, Surface } from './surface'
import { renderShadow, renderSprite, type ShadowSprite, type Sprite } from './voxel'

/** Still pictures of vessels for the panels, drawn with the same models, light and colours as the sea. */

const HEADING = 0.52
const cache = new Map<string, { sprite: Sprite; shadow: ShadowSprite }>()

/**
 * Paints one vessel in the middle of a canvas, one canvas pixel per sea pixel. With `sea`, it floats on
 * a patch of water with its shadow; without, the canvas is left see-through around it.
 */
export function paintVessel(canvas: HTMLCanvasElement, stage: Stage, status: Status, livery: Livery, sea: boolean): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  const img = new ImageData(w, h)
  const s = new Surface(w, h, new Uint32Array(img.data.buffer))
  if (sea) s.fill(pack(SEA.base))

  const wreck = status === 'dropped' ? WRECK_POSE[stage] : null
  const key = `${stage}|${status}`
  let art = cache.get(key)
  if (!art) {
    const model = vesselModel(stage, status, 0)
    const heel = wreck ? wreck.heel : 0
    const heading = wreck?.heading ?? HEADING
    art = { sprite: renderSprite(model, heading, heel, { outline: true, crease: true }), shadow: renderShadow(model, heading, heel) }
    cache.set(key, art)
  }
  const sp = art.sprite

  // Centre what shows above the water.
  let top = sp.h
  let bottom = 0
  let left = sp.w
  let right = 0
  const sink = wreck ? wreck.sink : 0
  for (let y = 0; y < sp.h; y++) {
    for (let x = 0; x < sp.w; x++) {
      const at = y * sp.w + x
      if (!sp.slot[at] || sp.z[at] < sink - (wreck ? 3 : 1)) continue
      if (y < top) top = y
      if (y > bottom) bottom = y
      if (x < left) left = x
      if (x > right) right = x
    }
  }
  const x = Math.round((w - (right - left + 1)) / 2) - left + sp.ox
  const y = Math.round((h - (bottom - top + 1)) / 2) - top + sp.oy

  if (sea && !wreck) drawShadow(s, art.shadow, x, y, pack(SEA.shadow), 0.55)
  drawSprite(s, sp, x, y, liveryLut(livery), {
    clipBelow: sink,
    waterline: sea ? pack(SEA.foamSoft) : undefined,
    sunk: wreck && sea ? pack(SEA.sunk) : undefined,
  })
  ctx.putImageData(img, 0, 0)
}
