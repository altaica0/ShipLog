import { pack } from './color'
import { rng } from './noise'
import { M, SCENERY_LUT, type Lut } from './palette'
import { renderShadow, renderSprite, SLOT_OUTLINE, VoxelModel, type ShadowSprite, type Sprite } from './voxel'

/** A handful of small fair-weather clouds, modelled and lit like everything else so they sit in the same world. */

export interface CloudArt {
  sprite: Sprite
  shadow: ShadowSprite
}

export const CLOUD_SHAPES = 6

/** Clouds get a soft blue edge instead of the ink outline, so they read as lighter than anything on the water. */
export const CLOUD_LUT: Lut = (() => {
  const lut = SCENERY_LUT.slice()
  lut[SLOT_OUTLINE] = pack([150, 192, 204])
  return lut
})()

function buildCloud(shape: number): VoxelModel {
  const rand = rng(977 + shape * 131)
  const m = new VoxelModel(-36, -13, 0, 36, 13, 14)
  // A row of overlapping puffs with a flat base: tallest in the middle, tapering to the ends.
  const puffs = 4 + Math.floor(rand() * 3)
  const length = 28 + rand() * 18
  for (let i = 0; i < puffs; i++) {
    const t = i / (puffs - 1)
    const edge = Math.abs(t - 0.5) * 2
    const cu = (t - 0.5) * length * 0.74 + (rand() - 0.5) * 3
    const cv = (rand() - 0.5) * 4
    const ru = 8.5 + rand() * 3 - edge * 2.5
    const rv = 6.5 + rand() * 2.5 - edge * 1.5
    const rz = 6.5 + rand() * 4.5 - edge * 3.2
    for (let z = 0; z <= Math.ceil(rz); z++) {
      for (let v = Math.floor(cv - rv); v <= Math.ceil(cv + rv); v++) {
        for (let u = Math.floor(cu - ru); u <= Math.ceil(cu + ru); u++) {
          const d = ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 + (z / rz) ** 2
          if (d <= 1) m.set(u, v, z, M.cloud)
        }
      }
    }
  }
  return m.finish()
}

const art: (CloudArt | undefined)[] = []

export function cloudArt(shape: number): CloudArt {
  const i = ((shape % CLOUD_SHAPES) + CLOUD_SHAPES) % CLOUD_SHAPES
  let a = art[i]
  if (!a) {
    const model = buildCloud(i)
    a = { sprite: renderSprite(model, 0, 0, { outline: true }), shadow: renderShadow(model, 0, 0) }
    art[i] = a
  }
  return a
}
