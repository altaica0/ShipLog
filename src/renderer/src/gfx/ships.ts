import type { Stage, Status } from '../../../shared/types'
import { M, slotOf } from './palette'
import { fixedTone, VoxelModel, type Vec3 } from './voxel'

/**
 * The three vessels, built voxel by voxel.
 *
 *   idea     → a lamp buoy marking the spot
 *   building → a single-masted sloop in bare timber
 *   shipped  → a painted two-masted brig under full sail
 *
 * Status changes the rig, not the hull: active vessels set their sails, paused and blocked ones furl
 * them and drop anchor, and dropped ones are dismasted hulks (the engine draws those half sunk).
 */

/** Sails and flags move through this many poses. */
export const FRAMES = 3

const SPAR = slotOf(M.spar, 1)
const SPAR_DARK = slotOf(M.spar, 0)
const ROPE = slotOf(M.rope, 0)

const clamp01 = (t: number): number => Math.max(0, Math.min(1, t))
const smooth = (t: number): number => {
  const c = clamp01(t)
  return c * c * (3 - 2 * c)
}
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const phase = (frame: number): number => (frame / FRAMES) * Math.PI * 2

// ---- Hull -------------------------------------------------------------------

interface HullSpec {
  stern: number
  bow: number
  /** Half the width at the widest point of the deck. */
  beam: number
  /** Width of the flat stern as a fraction of the beam. */
  sternWidth: number
  /** Height of the deck at each station along the hull. */
  deck: (u: number) => number
  /** Painted band below the rail. */
  band: boolean
  /** Gunports along the band. */
  ports: boolean
}

function halfBeam(h: HullSpec, u: number, z: number): number {
  const t = (u - h.stern) / (h.bow - h.stern)
  let plan: number
  if (t < 0.28) plan = h.sternWidth + (1 - h.sternWidth) * smooth(t / 0.28)
  else if (t < 0.5) plan = 1
  else plan = Math.pow(Math.max(0, 1 - Math.pow((t - 0.5) / 0.5, 2.1)), 0.78)
  const top = h.deck(u)
  const flare = 0.72 + 0.28 * smooth((z + 2) / (top + 2))
  return h.beam * plan * flare
}

function buildHull(m: VoxelModel, h: HullSpec): void {
  const width = (u: number, z: number): number => {
    if (u < h.stern || u > h.bow) return -1
    return Math.floor(halfBeam(h, u, Math.min(z, h.deck(u))) + 0.35)
  }
  const inside = (u: number, v: number, z: number): boolean => z >= -2 && z <= h.deck(u) && Math.abs(v) <= width(u, z)

  for (let u = h.stern; u <= h.bow; u++) {
    const top = h.deck(u)
    for (let z = -2; z <= top + 1; z++) {
      const zz = Math.min(z, top)
      const hb = width(u, zz)
      for (let v = -hb; v <= hb; v++) {
        const shell = !inside(u - 1, v, zz) || !inside(u + 1, v, zz) || !inside(u, v - 1, zz) || !inside(u, v + 1, zz)
        if (z === top + 1) {
          // Rail around the edge of each deck, open at the middle of a step so there's a way through.
          if (shell && !(Math.abs(v) <= 1 && inside(u, v, zz) && (h.deck(u + 1) < top || h.deck(u - 1) < top) && u > h.stern && u < h.bow)) {
            m.set(u, v, z, M.trim)
          }
          continue
        }
        let mat: number
        if (z <= 0) mat = M.bottom
        else if (z === top && !shell) mat = M.deck
        else if (z === top - 1 && shell && h.band) mat = h.ports && (u - h.stern) % 3 === 1 && u > h.stern + 1 && u < h.bow - 4 ? M.port : M.band
        else mat = M.hull
        m.set(u, v, z, mat)
      }
    }
  }
}

// ---- Sails and flags --------------------------------------------------------

/** A square sail hung from a yard, bellied forward by the wind. `across` runs -1..1, `down` 0..1. */
function squareSail(
  m: VoxelModel,
  mastU: number,
  zTop: number,
  zBot: number,
  hwTop: number,
  hwBot: number,
  belly: number,
  brace: number,
  frame: number,
): void {
  const yd = [Math.sin(brace), Math.cos(brace)]
  const fw = [Math.cos(brace), -Math.sin(brace)]
  const breathe = 1 + 0.12 * Math.sin(phase(frame))
  m.sheet(
    (s, t) => {
      const a = s * 2 - 1
      const hw = hwTop + (hwBot - hwTop) * t
      const arch = 1.5 * (1 - a * a) * t * t
      const z = zTop - (zTop - zBot) * t + arch
      const b =
        belly * breathe * Math.pow(1 - a * a, 0.7) * Math.sin(Math.PI * (0.12 + 0.8 * t)) + 0.3 * Math.sin(a * 4 + phase(frame)) * t
      const off = 1.7 + b
      return [mastU + fw[0] * off + yd[0] * a * hw, fw[1] * off + yd[1] * a * hw, z]
    },
    () => M.sail,
    Math.ceil(hwBot * 5),
    Math.ceil((zTop - zBot) * 3),
  )
}

/** The yard a square sail hangs from, with the canvas rolled up beneath it when furled. */
function yard(m: VoxelModel, mastU: number, z: number, hw: number, brace: number, furled: boolean): void {
  const yd = [Math.sin(brace), Math.cos(brace)]
  const fw = [Math.cos(brace), -Math.sin(brace)]
  const cu = mastU + fw[0] * 0.9
  const cv = fw[1] * 0.9
  m.spar([cu - yd[0] * hw, cv - yd[1] * hw, z], [cu + yd[0] * hw, cv + yd[1] * hw, z], SPAR)
  if (!furled) return
  const n = Math.ceil(hw * 2.4)
  for (let k = -n; k <= n; k++) {
    const a = k / n
    const reach = a * (hw - 0.8)
    m.set(cu + fw[0] * 0.6 + yd[0] * reach, cv + fw[1] * 0.6 + yd[1] * reach, z - 1, M.sail)
    if (Math.abs(k) % 5 === 2) m.set(cu + fw[0] * 0.6 + yd[0] * reach, cv + fw[1] * 0.6 + yd[1] * reach, z - 2, M.sail)
  }
}

/** A three-cornered sail (jib): `a`-`b` is the edge laced to the stay, `c` the free corner. */
function triSail(m: VoxelModel, a: Vec3, b: Vec3, c: Vec3, belly: number, frame: number): void {
  const breathe = 1 + 0.14 * Math.sin(phase(frame) + 1)
  const len = (p: Vec3, q: Vec3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
  m.sheet(
    (s, t) => {
      const p = lerp3(lerp3(a, b, s), c, t)
      const bump = Math.sin(Math.PI * s) * Math.pow(Math.sin(Math.PI * (0.06 + 0.88 * t)), 0.8)
      p[1] += belly * breathe * bump + 0.25 * Math.sin(s * 5 + phase(frame)) * t
      return p
    },
    () => M.sail,
    Math.ceil(len(a, b) * 3),
    Math.ceil(Math.max(len(a, c), len(b, c)) * 3),
  )
}

/** A four-cornered fore-and-aft sail (gaff mainsail, spanker). */
function quadSail(m: VoxelModel, throat: Vec3, peak: Vec3, tack: Vec3, clew: Vec3, belly: number, frame: number): void {
  const breathe = 1 + 0.14 * Math.sin(phase(frame) + 2)
  m.sheet(
    (s, t) => {
      const p = lerp3(lerp3(throat, peak, s), lerp3(tack, clew, s), t)
      const bump = Math.sin(Math.PI * (0.05 + 0.85 * s)) * Math.sin(Math.PI * (0.08 + 0.84 * t))
      p[1] += belly * breathe * bump + 0.25 * Math.sin(t * 5 + phase(frame)) * s
      return p
    },
    () => M.sail,
    Math.ceil(Math.max(Math.abs(peak[0] - throat[0]), Math.abs(clew[0] - tack[0])) * 3.2) + 6,
    Math.ceil(Math.abs(throat[2] - tack[2]) * 3.2) + 6,
  )
}

/** A long tapering pennant streaming aft from the top of a staff, or hanging limp against it. */
function pennant(m: VoxelModel, top: Vec3, len: number, height: number, frame: number, flying: boolean): void {
  if (!flying) {
    for (let k = 0; k < Math.min(len, 5); k++) {
      m.set(top[0] - 1, top[1], top[2] - k, M.flag, fixedTone(k < 2 ? 2 : 1))
      if (k < 2) m.set(top[0] - 2, top[1], top[2] - k, M.flag, fixedTone(2))
    }
    return
  }
  m.sheet(
    (s, t) => {
      const x = s * len
      const h = Math.max(1, height * (1 - s * 0.8))
      const wave = Math.sin(x * 0.85 - phase(frame)) * 0.55 * s
      const lift = Math.sin(x * 0.7 - phase(frame)) * 0.9 * s
      return [top[0] - 0.8 - x, top[1] + wave, top[2] - t * (h - 1) + lift]
    },
    () => M.flag,
    len * 3,
    Math.ceil(height * 3),
  )
}

/** A rectangular ensign on a staff. */
function ensign(m: VoxelModel, top: Vec3, len: number, height: number, frame: number, flying: boolean): void {
  if (!flying) {
    for (let k = 0; k < height + 1; k++) {
      m.set(top[0] - 1, top[1], top[2] - k, M.flag, fixedTone(2))
      if (k < height) m.set(top[0] - 2, top[1], top[2] - 1 - k, M.flag, fixedTone(1))
    }
    return
  }
  m.sheet(
    (s, t) => {
      const x = s * len
      const wave = Math.sin(x * 1.0 - phase(frame)) * 0.6 * s
      return [top[0] - 0.8 - x, top[1] + wave, top[2] - t * (height - 1) + Math.sin(x * 0.8 - phase(frame)) * 0.6 * s]
    },
    () => M.flag,
    len * 3,
    height * 3,
  )
}

/** Swings a point on a boom-hung sail out to leeward around its mast. */
function eased(p: Vec3, mastU: number, angle: number): Vec3 {
  const du = p[0] - mastU
  return [mastU + du * Math.cos(angle), p[1] + du * Math.sin(angle), p[2]]
}

// ---- Vessels ----------------------------------------------------------------

const METAL = slotOf(M.metal, 1)

function buildBuoy(status: Status, frame: number): VoxelModel {
  const m = new VoxelModel(-11, -7, -3, 7, 7, 27)
  const disc = (z: number, r: number, mat: number): void => {
    m.fill(-6, -6, z, 6, 6, z, (u, v) => (u * u + v * v <= r * r ? mat : 0))
  }
  // A broad float drum in the project's colour with a white belt.
  disc(-2, 4.0, M.bottom)
  disc(-1, 4.9, M.bottom)
  disc(0, 5.5, M.bottom)
  disc(1, 5.8, M.buoy)
  disc(2, 5.8, M.paint)
  disc(3, 5.8, M.buoy)
  disc(4, 5.6, M.buoy)
  // Open lattice tower: four legs and a brace ring, drawn as lines so the sea shows through.
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) m.spar([a * 3.4, b * 3.4, 4.6], [a * 1.2, b * 1.2, 11], METAL, 1, false)
    m.spar([a * 2.3, -2.3, 8], [a * 2.3, 2.3, 8], METAL, 1, false)
    m.spar([-2.3, a * 2.3, 8], [2.3, a * 2.3, 8], METAL, 1, false)
  }
  // Lantern: the idea itself.
  disc(11, 1.9, M.metal)
  disc(12, 1.5, M.lamp)
  disc(13, 1.5, M.lamp)
  disc(14, 1.9, M.metal)
  m.set(0, 0, 15, M.metal)

  if (status !== 'dropped') {
    m.spar([0, 0, 15], [0, 0, 22], SPAR_DARK, 1, false)
    pennant(m, [0, 0, 22], 7, 3, frame, status === 'active')
  }
  return m.finish()
}

function anchorLine(m: VoxelModel, u: number, v: number, z: number): void {
  m.spar([u, v, z], [u + 2.5, v + Math.sign(v) * 2, -3], ROPE, 1, false)
}

function buildSloop(status: Status, frame: number): VoxelModel {
  const m = new VoxelModel(-17, -10, -3, 21, 9, 34)
  const hull: HullSpec = { stern: -11, bow: 12, beam: 4.4, sternWidth: 0.68, deck: () => 4, band: true, ports: false }
  buildHull(m, hull)

  // Low cabin aft with a lit window on each side, and a little of the clutter of a boat still being fitted out.
  m.box(-8, -2, 5, -4, 2, 6, M.wall)
  m.box(-8, -2, 7, -4, 2, 7, M.crate)
  m.set(-6, 2, 6, M.lamp, fixedTone(1))
  m.set(-6, -2, 6, M.lamp, fixedTone(1))
  m.set(-4, 0, 5, M.port)
  m.set(-4, 0, 6, M.port)
  m.box(6, -1, 5, 7, 0, 5, M.crate)
  m.set(-10, 0, 5, M.spar)

  const dropped = status === 'dropped'
  const sailing = status === 'active'
  const MAST = 2
  const EASE = 0.4
  const mastTop = dropped ? 14 : 28

  m.spar([11, 0, 5.5], [dropped ? 14 : 18, 0, dropped ? 6.5 : 7.8], SPAR)
  m.spar([MAST, 0, 5], [MAST, 0, mastTop], SPAR)
  m.spar([MAST + 1, 0, 5], [MAST + 1, 0, Math.min(mastTop, 14)], SPAR)
  if (dropped) {
    // Snapped topmast lying across the deck.
    m.spar([1, -1, 6], [-9, 3, 7], SPAR, 1, false)
    return m.pitched(0.4, 2, 0).finish()
  }

  m.spar([18, 0, 7.8], [MAST + 0.4, 0, 27.5], ROPE, 1, false)
  m.spar([MAST, 0, 27.5], [-11, 0, 5.6], ROPE, 1, false)

  if (sailing) {
    const sw = (p: Vec3): Vec3 => eased(p, MAST, EASE)
    m.spar(sw([1.5, 0, 8.5]), sw([-12.5, 0, 9]), SPAR)
    m.spar(sw([1.5, 0, 21]), sw([-7.8, 0, 26.5]), SPAR)
    quadSail(m, sw([1, 0, 21]), sw([-7.6, 0, 26.2]), sw([1, 0, 9.2]), sw([-12.4, 0, 9.6]), -1.6, frame)
    triSail(m, [17.6, 0, 7.9], [3, 0, 26], [4, -3, 8.6], -1.2, frame)
  } else {
    // Gaff lowered onto the boom with the mainsail stowed between them; jib bundled on the bowsprit.
    m.spar([1.5, 0, 8.5], [-12.5, 0, 9], SPAR)
    m.spar([1.5, 0, 11], [-11, 0, 11.4], SPAR)
    for (let u = -11; u <= 1; u++) m.set(u, 0, 10, M.sail)
    for (let k = 0; k <= 5; k++) m.set(12.5 + k * 0.9, 0, 7 + k * 0.36, M.sail)
    anchorLine(m, 9, 3, 4)
  }
  m.spar([MAST, 0, 28], [MAST, 0, 31.4], SPAR_DARK, 1, false)
  pennant(m, [MAST, 0, 31], 8, 3, frame, sailing)
  return m.finish()
}

function buildBrig(status: Status, frame: number): VoxelModel {
  const m = new VoxelModel(-24, -13, -3, 31, 13, 43)
  const hull: HullSpec = {
    stern: -16,
    bow: 18,
    beam: 5.3,
    sternWidth: 0.76,
    deck: (u) => (u <= -9 ? 7 : u >= 13 ? 6 : 5),
    band: true,
    ports: true,
  }
  buildHull(m, hull)

  // Great-cabin windows across the stern and a lantern above them.
  for (const v of [-2, 0, 2]) m.set(-16, v, 5, M.lamp, fixedTone(2))
  m.set(-16, 0, 9, M.lamp, fixedTone(3))
  // Cabin door and windows under the quarterdeck, a hatch amidships, a few fittings.
  m.set(-9, 0, 6, M.port)
  m.set(-9, 0, 7, M.port)
  m.set(-9, 2, 7, M.lamp, fixedTone(1))
  m.set(-9, -2, 7, M.lamp, fixedTone(1))
  m.box(1, -1, 5, 3, 1, 5, M.port)
  m.set(11, 0, 6, M.metal)
  m.set(-12, 0, 8, M.spar)
  m.set(-12, 0, 9, M.spar)
  m.box(5, 2, 6, 6, 3, 6, M.crate)
  m.set(-6, -3, 6, M.crate)

  const dropped = status === 'dropped'
  const sailing = status === 'active'
  const FORE = 8
  const MAIN = -4
  const foreTop = dropped ? 16 : 32
  const mainTop = dropped ? 22 : 36
  const BRACE = 0.55
  const EASE = 0.3

  m.spar([17, 0, 7], [dropped ? 22 : 28, 0, dropped ? 8.8 : 11], SPAR)
  for (const [u, top, stout] of [
    [FORE, foreTop, 18],
    [MAIN, mainTop, 20],
  ] as const) {
    m.spar([u, 0, 6], [u, 0, top], SPAR)
    m.spar([u + 1, 0, 6], [u + 1, 0, Math.min(top, stout)], SPAR)
  }
  if (dropped) {
    m.spar([FORE + 1, 0, 15], [FORE + 9, 4, 7], SPAR, 1, false)
    m.spar([MAIN - 7, -1, 16], [MAIN + 5, 1, 16.5], SPAR, 1, false)
    return m.pitched(0.34, 2, 0).finish()
  }

  // Standing rigging.
  m.spar([28, 0, 11], [FORE + 0.4, 0, 31.5], ROPE, 1, false)
  m.spar([MAIN, 0, 35.5], [FORE + 1, 0, 18], ROPE, 1, false)
  m.spar([MAIN, 0, 35.5], [-16, 0, 9], ROPE, 1, false)
  if (!sailing) {
    for (const side of [-1, 1]) {
      m.spar([FORE, 0, 23], [FORE - 3, side * 5, 6], ROPE, 1, false)
      m.spar([MAIN, 0, 25], [MAIN - 3, side * 5, 6], ROPE, 1, false)
    }
  }

  const yards: readonly [mast: number, z: number, hw: number][] = [
    [FORE, 15, 8.6],
    [FORE, 25, 6.6],
    [FORE, 31, 4.6],
    [MAIN, 16, 9.6],
    [MAIN, 27.5, 7.4],
    [MAIN, 34.5, 5.0],
  ]
  for (const [mast, z, hw] of yards) yard(m, mast, z, hw, BRACE, !sailing)

  if (sailing) {
    const sw = (p: Vec3): Vec3 => eased(p, MAIN, EASE)
    squareSail(m, FORE, 14.5, 8.6, 8.3, 8.8, 2.3, BRACE, frame)
    squareSail(m, FORE, 24.5, 16, 6.3, 8.2, 2.0, BRACE, frame)
    squareSail(m, FORE, 30.5, 26, 4.3, 6.2, 1.3, BRACE, frame)
    squareSail(m, MAIN, 15.5, 9.6, 9.3, 9.7, 2.5, BRACE, frame)
    squareSail(m, MAIN, 27, 17, 7.1, 9.2, 2.2, BRACE, frame)
    squareSail(m, MAIN, 34, 28.5, 4.7, 7.0, 1.4, BRACE, frame)
    m.spar(sw([MAIN - 0.5, 0, 9.5]), sw([-18, 0, 10.2]), SPAR)
    m.spar(sw([MAIN - 0.5, 0, 20.5]), sw([-12.6, 0, 25.6]), SPAR)
    quadSail(m, sw([MAIN - 1, 0, 20]), sw([-12.4, 0, 25.2]), sw([MAIN - 1, 0, 10.2]), sw([-17.6, 0, 10.8]), -1.3, frame)
    triSail(m, [27.6, 0, 11], [FORE + 1.2, 0, 29.5], [FORE + 4, -2.6, 10.4], -1.2, frame)
  } else {
    // Spanker brailed up to the gaff and mast, jib stowed along the bowsprit.
    m.spar([MAIN - 0.5, 0, 9.5], [-18, 0, 10.2], SPAR)
    m.spar([MAIN - 0.5, 0, 20.5], [-12.6, 0, 25.6], SPAR)
    for (let k = 0; k <= 8; k++) m.set(MAIN - 1.2 - k, 0, 19.6 + k * 0.63, M.sail)
    for (let z = 11; z <= 19; z++) m.set(MAIN - 1, 0, z, M.sail)
    for (let k = 0; k <= 8; k++) m.set(18.5 + k, 0, 8.2 + k * 0.36, M.sail)
    anchorLine(m, 13, 4, 5)
  }

  m.spar([MAIN, 0, 36], [MAIN, 0, 40.4], SPAR_DARK, 1, false)
  pennant(m, [MAIN, 0, 40], 10, 3, frame, sailing)
  m.spar([-16, 0, 8], [-19, 0, 15], SPAR_DARK, 1, false)
  ensign(m, [-19, 0, 15], 7, 4, frame, sailing)
  return m.finish()
}

/**
 * How a dropped vessel sits in the water: rolled over and partly under. A buoy also gets a heading,
 * picked so that it topples sideways across the screen where the lean reads clearly.
 */
export const WRECK_POSE: Record<Stage, { heel: number; sink: number; heading?: number }> = {
  idea: { heel: 0.95, sink: 2, heading: Math.PI / 3 },
  building: { heel: 0.3, sink: 3 },
  shipped: { heel: 0.28, sink: 4 },
}

const cache = new Map<string, VoxelModel>()

/** Whether a vessel's rig moves (sails breathing, flags flying) and so needs more than one pose. */
export function isAnimated(_stage: Stage, status: Status): boolean {
  return status === 'active'
}

/** The voxel model for a vessel in one pose. Models are built once and shared. */
export function vesselModel(stage: Stage, status: Status, frame: number): VoxelModel {
  const f = isAnimated(stage, status) ? ((frame % FRAMES) + FRAMES) % FRAMES : 0
  // Paused and blocked vessels share a rig; only their colours differ.
  const rig = status === 'blocked' ? 'paused' : status
  const key = `${stage}|${rig}|${f}`
  let model = cache.get(key)
  if (!model) {
    model = stage === 'idea' ? buildBuoy(rig, f) : stage === 'building' ? buildSloop(rig, f) : buildBrig(rig, f)
    cache.set(key, model)
  }
  return model
}

/** Stable key for a vessel's shape, for caching sprites drawn from it. */
export function vesselModelKey(stage: Stage, status: Status, frame: number): string {
  const f = isAnimated(stage, status) ? ((frame % FRAMES) + FRAMES) % FRAMES : 0
  return `${stage}|${status === 'blocked' ? 'paused' : status}|${f}`
}
