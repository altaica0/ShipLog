import { mix, pack, rampFrom, weather, type Ramp, type RGB } from './color'
import { SLOT_CREASE, SLOT_OUTLINE } from './voxel'

/**
 * The one palette for the whole app. The sea canvas, the sprites and the parchment panels (through
 * the CSS variables in styles.css) all draw from these colours, so nothing on screen looks like it
 * came from somewhere else.
 */

export const INK: RGB = [38, 30, 42]
export const INK_SOFT: RGB = [70, 50, 54]
export const GOLD: RGB = [250, 212, 96]

export const SEA = {
  deep2: [27, 150, 150] as RGB,
  deep1: [32, 169, 160] as RGB,
  base: [38, 186, 168] as RGB,
  lite: [58, 200, 180] as RGB,
  shallow: [92, 215, 193] as RGB,
  shoal: [146, 229, 203] as RGB,
  foam: [240, 252, 246] as RGB,
  foamSoft: [178, 238, 224] as RGB,
  glint: [206, 248, 236] as RGB,
  ripple: [31, 172, 160] as RGB,
  shadow: [24, 138, 142] as RGB,
  sunk: [28, 150, 150] as RGB,
  sunkDark: [24, 132, 138] as RGB,
}

/** Material ids. A sprite pixel is `material * 4 + tone + 1`. */
export const M = {
  hull: 1,
  band: 2,
  bottom: 3,
  deck: 4,
  trim: 5,
  spar: 6,
  sail: 7,
  sailMark: 8,
  flag: 9,
  metal: 10,
  lamp: 11,
  paint: 12,
  roof: 13,
  rope: 14,
  buoy: 15,
  port: 16,
  crate: 17,
  sand: 20,
  sandWet: 21,
  grass: 22,
  grassDark: 23,
  rock: 24,
  cliff: 25,
  leaf: 26,
  trunk: 27,
  wall: 28,
  plank: 29,
  flower: 30,
  cloud: 31,
  glass: 32,
  leafLight: 33,
} as const

export const slotOf = (material: number, tone: 0 | 1 | 2 | 3): number => material * 4 + tone + 1

const RAMPS: Record<number, Ramp> = {
  [M.hull]: [
    [56, 38, 44],
    [84, 54, 50],
    [114, 76, 60],
    [146, 102, 74],
  ],
  [M.band]: rampFrom([64, 110, 214]),
  [M.bottom]: [
    [38, 66, 78],
    [48, 84, 90],
    [60, 102, 102],
    [76, 120, 114],
  ],
  [M.deck]: [
    [146, 106, 74],
    [184, 142, 96],
    [214, 178, 124],
    [236, 206, 154],
  ],
  [M.trim]: [
    [122, 78, 44],
    [170, 116, 54],
    [214, 162, 74],
    [244, 204, 110],
  ],
  [M.spar]: [
    [58, 38, 36],
    [86, 56, 42],
    [116, 80, 54],
    [146, 106, 72],
  ],
  [M.sail]: [
    [158, 156, 172],
    [204, 198, 190],
    [236, 228, 206],
    [253, 248, 234],
  ],
  [M.sailMark]: rampFrom([64, 110, 214]),
  [M.flag]: rampFrom([64, 110, 214]),
  [M.metal]: [
    [46, 46, 58],
    [72, 74, 88],
    [104, 108, 122],
    [142, 148, 158],
  ],
  [M.lamp]: [
    [226, 158, 52],
    [248, 204, 78],
    [255, 232, 132],
    [255, 246, 196],
  ],
  [M.paint]: [
    [150, 160, 180],
    [198, 204, 212],
    [232, 234, 230],
    [251, 251, 245],
  ],
  [M.roof]: [
    [126, 38, 52],
    [172, 52, 54],
    [210, 72, 60],
    [238, 114, 88],
  ],
  [M.rope]: [INK_SOFT, INK_SOFT, [96, 70, 62], [120, 92, 78]],
  [M.buoy]: rampFrom([226, 84, 64]),
  [M.port]: [INK, INK, INK_SOFT, INK_SOFT],
  [M.crate]: [
    [104, 70, 46],
    [142, 98, 58],
    [178, 132, 78],
    [206, 164, 104],
  ],
  [M.sand]: [
    [190, 160, 112],
    [220, 194, 138],
    [240, 220, 164],
    [251, 238, 196],
  ],
  [M.sandWet]: [
    [150, 150, 118],
    [176, 176, 132],
    [200, 196, 146],
    [218, 212, 162],
  ],
  [M.grass]: [
    [52, 110, 70],
    [78, 142, 72],
    [112, 172, 80],
    [156, 200, 98],
  ],
  [M.grassDark]: [
    [44, 96, 68],
    [64, 126, 70],
    [92, 154, 76],
    [132, 182, 90],
  ],
  [M.rock]: [
    [78, 78, 96],
    [110, 110, 122],
    [146, 146, 150],
    [184, 184, 180],
  ],
  [M.cliff]: [
    [96, 68, 62],
    [130, 94, 72],
    [164, 126, 90],
    [194, 158, 116],
  ],
  [M.leaf]: [
    [30, 84, 66],
    [44, 116, 68],
    [72, 150, 72],
    [124, 186, 84],
  ],
  [M.leafLight]: [
    [44, 116, 68],
    [72, 150, 72],
    [124, 186, 84],
    [168, 208, 104],
  ],
  [M.trunk]: [
    [80, 56, 48],
    [112, 80, 58],
    [148, 110, 74],
    [180, 142, 98],
  ],
  [M.wall]: [
    [164, 146, 136],
    [208, 190, 162],
    [238, 222, 192],
    [251, 242, 218],
  ],
  [M.plank]: [
    [84, 60, 48],
    [120, 88, 60],
    [158, 120, 80],
    [190, 152, 104],
  ],
  [M.flower]: [
    [214, 110, 150],
    [240, 150, 176],
    [252, 200, 210],
    [255, 232, 236],
  ],
  [M.cloud]: [
    [176, 204, 212],
    [212, 230, 232],
    [240, 246, 244],
    [255, 255, 252],
  ],
  [M.glass]: [
    [70, 110, 140],
    [104, 156, 180],
    [150, 204, 216],
    [206, 238, 240],
  ],
}

/** Raw, unpainted timber for vessels still being built. */
const TIMBER: Ramp = [
  [118, 74, 52],
  [156, 104, 64],
  [192, 138, 84],
  [220, 172, 110],
]
const TIMBER_WARM: Ramp = [
  [124, 70, 48],
  [166, 98, 58],
  [200, 130, 76],
  [226, 164, 100],
]
const HULL_WARM: Ramp = [
  [62, 36, 38],
  [94, 52, 42],
  [128, 74, 50],
  [160, 100, 64],
]

/** Colours a project can fly. Red is left out on purpose: red always means blocked. */
export const ACCENTS: readonly RGB[] = [
  [64, 112, 216],
  [236, 236, 228],
  [70, 172, 98],
  [236, 122, 58],
  [146, 96, 206],
  [222, 96, 154],
  [50, 68, 132],
  [236, 180, 52],
]

const LAMP_OFF: Ramp = [
  [82, 80, 84],
  [108, 104, 102],
  [134, 128, 120],
  [160, 154, 140],
]
const RED: Ramp = RAMPS[M.roof]
const DRIFTWOOD: RGB = [132, 134, 126]

export type Lut = Uint32Array

function baseLut(): Lut {
  const lut = new Uint32Array(256)
  for (const key of Object.keys(RAMPS)) {
    const m = Number(key)
    const r = RAMPS[m]
    for (let t = 0; t < 4; t++) lut[m * 4 + t + 1] = pack(r[t])
  }
  lut[SLOT_OUTLINE] = pack(INK)
  lut[SLOT_CREASE] = pack(INK_SOFT)
  return lut
}

function setRamp(lut: Lut, material: number, ramp: Ramp): void {
  for (let t = 0; t < 4; t++) lut[material * 4 + t + 1] = pack(ramp[t])
}

/** Colours for scenery (islands, clouds): the plain palette. */
export const SCENERY_LUT: Lut = baseLut()

export interface Livery {
  /** Index into ACCENTS. */
  accent: number
  /** 0 or 1: which timber the hull is cut from. */
  timber: 0 | 1
  /** Raw timber hull (still building) instead of a painted one. */
  raw: boolean
  lamp: 'lit' | 'dim' | 'off' | 'red'
  /** Fly a red flag instead of the project's own colour. */
  redFlag: boolean
  /** Weathered, colourless palette for abandoned vessels. */
  wreck: boolean
}

const lutCache = new Map<string, Lut>()

/** The colour table for one vessel: the shared palette plus that project's own colours. */
export function liveryLut(l: Livery): Lut {
  const key = `${l.accent}|${l.timber}|${l.raw ? 1 : 0}|${l.lamp}|${l.redFlag ? 1 : 0}|${l.wreck ? 1 : 0}`
  const hit = lutCache.get(key)
  if (hit) return hit

  const lut = baseLut()
  const accent = rampFrom(ACCENTS[l.accent % ACCENTS.length])
  setRamp(lut, M.band, accent)
  setRamp(lut, M.sailMark, accent)
  setRamp(lut, M.buoy, accent)
  setRamp(lut, M.flag, l.redFlag ? RED : accent)
  if (l.raw) setRamp(lut, M.hull, l.timber ? TIMBER_WARM : TIMBER)
  else if (l.timber) setRamp(lut, M.hull, HULL_WARM)
  if (l.lamp === 'off') setRamp(lut, M.lamp, LAMP_OFF)
  else if (l.lamp === 'dim') setRamp(lut, M.lamp, [RAMPS[M.lamp][0], RAMPS[M.lamp][0], RAMPS[M.lamp][1], RAMPS[M.lamp][1]])
  else if (l.lamp === 'red') setRamp(lut, M.lamp, [RED[1], RED[2], RED[3], [255, 170, 140]])

  if (l.wreck) {
    // Sun-bleached driftwood: the colour mostly gone, but still a solid thing with the same dark outline as the rest.
    for (let s = 1; s < 254; s++) {
      const c = lut[s]
      if (!c) continue
      const rgb: RGB = [c & 255, (c >> 8) & 255, (c >> 16) & 255]
      lut[s] = pack(weather(rgb, DRIFTWOOD, 0.34))
    }
    lut[SLOT_OUTLINE] = pack(mix(INK, SEA.shadow, 0.16))
    lut[SLOT_CREASE] = pack(mix(INK_SOFT, SEA.shadow, 0.3))
  }

  lutCache.set(key, lut)
  return lut
}
