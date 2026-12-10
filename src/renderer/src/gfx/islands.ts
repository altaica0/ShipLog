import type { IslandObstacle } from '../seaSim'
import { fixedTone, renderShadow, renderSprite, CY, CZ, VoxelModel, type ShadowSprite, type Sprite } from './voxel'
import { M } from './palette'
import { rng, valueNoise } from './noise'

/**
 * The fixed landmarks of the bay. They never move, so they work as places to remember things by
 * ("the game ideas are over by the lighthouse"), and ships steer around them.
 */

export interface IslandDef extends IslandObstacle {
  seed: number
  kind: 'harbour' | 'cay' | 'islet'
}

export const ISLANDS: readonly IslandDef[] = [
  // The extra circle keeps ships clear of the pier and the rowboat tied up beside it.
  { wx: 262, wy: -134, r: 40, seed: 0.5, kind: 'harbour', extra: [{ dx: -56, dy: 16, r: 15 }] },
  { wx: -252, wy: 126, r: 27, seed: 1.7, kind: 'cay' },
  { wx: 244, wy: 142, r: 18, seed: 2.9, kind: 'islet' },
]

/** Islands are a little wider than they are deep. */
const DEPTH = 0.86

/** Distance from the shoreline in sea units, measured in island-local flat coordinates. Negative is land. */
function shoreLocal(isl: IslandDef, u: number, v: number): number {
  const y = v * DEPTH
  const a = Math.atan2(y, u)
  const s = isl.seed
  const rr = isl.r * (1 + 0.13 * Math.sin(a * 2 + s * 3.1) + 0.09 * Math.sin(a * 3 + s * 7.3) + 0.045 * Math.sin(a * 5 - s * 2.7))
  return Math.hypot(u, y) - rr
}

/** Distance from an island's shoreline for a point on the chart. Negative is land. */
export function shoreDistance(isl: IslandDef, wx: number, wy: number): number {
  return shoreLocal(isl, wx - isl.wx, (wy - isl.wy) / CY)
}

/** How far from an island's centre (on screen) anything belonging to it can reach. */
export function islandReach(isl: IslandDef): number {
  return isl.r * 1.5 + 34
}

// ---- Scenery pieces ---------------------------------------------------------

function palm(m: VoxelModel, u: number, v: number, z: number, height: number, lean: number, sway: number): void {
  for (let k = 0; k <= height; k++) {
    const t = k / height
    m.set(u + lean * t * t * 2.6, v, z + k, M.trunk)
  }
  const cu = u + lean * 2.6
  const cz = z + height
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.35
    for (let k = 1; k <= 6; k++) {
      const t = k / 6
      const reach = 5 * t
      const dz = 1.6 * Math.sin(t * Math.PI * 0.8) - 3.1 * t * t
      m.set(cu + Math.cos(a) * reach + sway * t, v + Math.sin(a) * reach, cz + 0.6 + dz, i % 2 ? M.leaf : M.leafLight)
    }
  }
  m.set(cu, v, cz + 1, M.leafLight)
  m.set(cu + 1, v, cz, M.crate)
}

function tree(m: VoxelModel, u: number, v: number, z: number, r: number, light: boolean): void {
  m.set(u, v, z, M.trunk)
  m.set(u, v, z + 1, M.trunk)
  const cz = z + 1.5 + r * 0.8
  const R = Math.ceil(r)
  for (let dz = -R; dz <= R; dz++) {
    for (let dv = -R; dv <= R; dv++) {
      for (let du = -R; du <= R; du++) {
        const d = (du * du + dv * dv) / (r * r) + (dz * dz) / (r * r * 0.72)
        if (d > 1) continue
        const bump = valueNoise((u + du) * 0.9 + 7, (v + dv + dz) * 0.9)
        if (d > 0.72 && bump < 0.34) continue
        m.set(u + du, v + dv, cz + dz, light && dz > 0 && bump > 0.45 ? M.leafLight : M.leaf)
      }
    }
  }
}

function rock(m: VoxelModel, u: number, v: number, z: number, r: number): void {
  const R = Math.ceil(r)
  for (let dz = 0; dz <= R; dz++) {
    for (let dv = -R; dv <= R; dv++) {
      for (let du = -R; du <= R; du++) {
        if ((du * du + dv * dv) / (r * r) + (dz * dz) / (r * r * 0.6) <= 1) m.set(u + du, v + dv, z + dz, M.rock)
      }
    }
  }
}

function house(m: VoxelModel, u: number, v: number, z: number, w: number, d: number): void {
  m.box(u, v, z, u + w - 1, v + d - 1, z + 2, M.wall)
  for (let k = 0; k * 2 < d + 2; k++) {
    m.box(u - 1, v - 1 + k, z + 3 + k, u + w, v + d - k, z + 3 + k, M.roof)
  }
  m.set(u + 1, v + d - 1, z, M.port)
  m.set(u + 1, v + d - 1, z + 1, M.port)
  m.set(u + w - 2, v + d - 1, z + 1, M.lamp, fixedTone(1))
  m.set(u + w - 1, v + 1, z + 1, M.glass, fixedTone(1))
}

function lighthouse(m: VoxelModel, u: number, v: number, z: number): Lamp {
  const disc = (zz: number, r: number, mat: number, flags = 0): void => {
    const R = Math.ceil(r)
    for (let dv = -R; dv <= R; dv++) for (let du = -R; du <= R; du++) if (du * du + dv * dv <= r * r) m.set(u + du, v + dv, zz, mat, flags)
  }
  const H = 17
  for (let k = 0; k < H; k++) {
    const band = (k >= 4 && k <= 6) || (k >= 11 && k <= 13)
    disc(z + k, 3.3 - k * 0.08, band ? M.roof : M.paint)
  }
  m.set(u, v + 3, z, M.port)
  m.set(u, v + 3, z + 1, M.port)
  disc(z + H, 3.2, M.metal)
  disc(z + H + 1, 1.7, M.lamp, fixedTone(2))
  disc(z + H + 2, 1.7, M.lamp, fixedTone(2))
  disc(z + H + 3, 2.3, M.roof)
  disc(z + H + 4, 1.3, M.roof)
  m.set(u, v, z + H + 5, M.metal)
  return { u, v, z: z + H + 1.5 }
}

function rowboat(m: VoxelModel, u: number, v: number): void {
  for (let du = 0; du < 7; du++) {
    const hw = du === 0 || du === 6 ? 0 : 1
    for (let dv = -hw; dv <= hw; dv++) {
      m.set(u + du, v + dv, 0, M.bottom)
      m.set(u + du, v + dv, 1, Math.abs(dv) === hw || du === 0 || du === 6 ? M.trim : M.crate)
    }
  }
}

interface Lamp {
  u: number
  v: number
  z: number
}

// ---- Island builder ---------------------------------------------------------

/** Height of the land at a point, in voxels. 0 is open water. */
function elevation(isl: IslandDef, u: number, v: number): number {
  const sd = shoreLocal(isl, u, v)
  if (sd >= 0) return 0
  const inland = -sd
  const wob = valueNoise(u * 0.13 + isl.seed * 9, v * 0.13) * 3
  if (isl.kind === 'islet') return inland > 9 + wob ? 3 : 1
  if (inland < 5.5 + wob) return 1
  if (isl.kind === 'harbour') {
    const hu = u - isl.r * 0.28
    const hv = v + isl.r * 0.34
    if (Math.hypot(hu, hv * 0.8) < isl.r * 0.36 + wob) return 8
  }
  return 4
}

function buildIsland(isl: IslandDef, sway: number): { model: VoxelModel; lamp?: Lamp } {
  const ru = Math.ceil(isl.r * 1.3)
  const rv = Math.ceil((isl.r * 1.3) / DEPTH)
  const m = new VoxelModel(-ru - 30, -rv - 2, -2, ru + 4, rv + 6, 34)
  const rand = rng(Math.round(isl.seed * 1000) + 7)
  let lamp: Lamp | undefined

  // Terrain: sand at the waterline, a grassy shelf behind it, and a rocky knoll on the big island.
  for (let v = -rv; v <= rv; v++) {
    for (let u = -ru; u <= ru; u++) {
      const h = elevation(isl, u, v)
      if (!h) continue
      const inland = -shoreLocal(isl, u, v)
      const patch = valueNoise(u * 0.09 + 31, v * 0.09 + isl.seed * 5)
      for (let z = 0; z <= h; z++) {
        let mat: number
        if (z < h) mat = h >= 8 && z >= 4 ? M.rock : z >= 2 ? M.cliff : M.sand
        else if (h === 1) mat = inland < 1.8 ? M.sandWet : M.sand
        else mat = patch > 0.56 ? M.grassDark : M.grass
        m.set(u, v, z, mat)
      }
      if (h > 1 && rand() < 0.012) m.set(u, v, h + 1, M.flower, fixedTone(rand() < 0.5 ? 1 : 3))
      if (h === 1 && inland > 2.5 && rand() < 0.006) m.set(u, v, 2, M.rock)
    }
  }

  const taken: [number, number, number][] = []
  const free = (u: number, v: number, gap: number): boolean => taken.every(([tu, tv, tr]) => Math.hypot(u - tu, v - tv) > gap + tr)
  const claim = (u: number, v: number, r: number): void => {
    taken.push([u, v, r])
  }

  if (isl.kind === 'harbour') {
    // Lighthouse on the knoll.
    const lu = Math.round(isl.r * 0.3)
    const lv = Math.round(-isl.r * 0.36)
    lamp = lighthouse(m, lu, lv, elevation(isl, lu, lv) + 1)
    claim(lu, lv, 5)

    // Pier running west from the beach, with a rowboat tied up beside it.
    const pv = Math.round(isl.r * 0.34)
    let shore = 0
    while (shoreLocal(isl, shore, pv) < -1.5) shore--
    for (let k = 0; k < 24; k++) {
      const u = shore + 3 - k
      for (let dv = -1; dv <= 1; dv++) m.set(u, pv + dv, 2, M.plank)
      if (k % 6 === 5 || k === 23) {
        for (const dv of [-2, 2]) for (let z = -2; z <= 3; z++) m.set(u, pv + dv, z, M.spar)
      }
    }
    m.box(shore - 6, pv - 1, 3, shore - 5, pv, 3, M.crate)
    m.set(shore - 6, pv - 1, 4, M.crate)
    m.set(shore - 11, pv + 1, 3, M.metal)
    rowboat(m, shore - 18, pv + 5)
    claim(shore, pv, 5)

    // A few houses behind the pier.
    for (const [hu, hv, w, d] of [
      [-0.5, 0.46, 6, 5],
      [-0.2, 0.66, 5, 4],
      [-0.62, 0.02, 5, 5],
    ] as const) {
      const u = Math.round(isl.r * hu)
      const v = Math.round(isl.r * hv)
      const h = elevation(isl, u + 2, v + 2)
      if (h !== 4) continue
      house(m, u, v, h + 1, w, d)
      claim(u + w / 2, v + d / 2, 4.5)
    }
  }

  if (isl.kind === 'cay') {
    // X marks the spot.
    const xu = Math.round(isl.r * 0.62)
    const xv = Math.round(isl.r * 0.5)
    if (elevation(isl, xu, xv) === 1) {
      for (const k of [-1, 0, 1]) {
        m.set(xu + k, xv + k * 2, 2, M.roof, fixedTone(2))
        m.set(xu + k, xv - k * 2, 2, M.roof, fixedTone(2))
      }
      claim(xu, xv, 3)
    }
  }

  // Trees on the grass, palms along the sand, rocks in the shallows.
  const trees = isl.kind === 'harbour' ? 16 : isl.kind === 'cay' ? 7 : 0
  for (let tries = 0, placed = 0; tries < 400 && placed < trees; tries++) {
    const u = Math.round((rand() * 2 - 1) * ru)
    const v = Math.round((rand() * 2 - 1) * rv)
    const h = elevation(isl, u, v)
    if (h < 4 || elevation(isl, u, v + 3) !== h || elevation(isl, u + 3, v) !== h || elevation(isl, u - 3, v) !== h) continue
    const r = 2.6 + rand() * 1.5
    if (!free(u, v, r + 1.5)) continue
    tree(m, u, v, h + 1, r, rand() < 0.6)
    claim(u, v, r)
    placed++
  }
  const palms = isl.kind === 'harbour' ? 6 : isl.kind === 'cay' ? 5 : 2
  for (let tries = 0, placed = 0; tries < 400 && placed < palms; tries++) {
    const u = Math.round((rand() * 2 - 1) * ru)
    const v = Math.round((rand() * 2 - 1) * rv)
    const h = elevation(isl, u, v)
    const inland = -shoreLocal(isl, u, v)
    if (!h || h > 4 || inland < 3 || (isl.kind !== 'islet' && h === 4 && inland > 12)) continue
    if (!free(u, v, 6)) continue
    palm(m, u, v, h + 1, 7 + Math.floor(rand() * 3), rand() < 0.5 ? -1 : 1, sway)
    claim(u, v, 2.5)
    placed++
  }
  const rocks = isl.kind === 'islet' ? 4 : 5
  for (let k = 0; k < rocks; k++) {
    const a = rand() * Math.PI * 2
    let d = isl.r * 0.6
    while (shoreLocal(isl, Math.cos(a) * d, (Math.sin(a) * d) / DEPTH) < 4 + rand() * 6) d += 1
    rock(m, Math.round(Math.cos(a) * d), Math.round((Math.sin(a) * d) / DEPTH), -1, 1.6 + rand() * 1.4)
  }

  return { model: m.finish(), lamp }
}

export interface IslandArt {
  def: IslandDef
  /** Two poses: the palms sway between them. */
  frames: [Sprite, Sprite]
  /** The shadow the island throws on the sea. */
  shadow: ShadowSprite
  /** Lighthouse lamp, as an offset from the island's origin on screen. */
  lamp?: { x: number; y: number }
}

const art = new Map<IslandDef, IslandArt>()

/** The finished sprite for an island. Built the first time it is asked for, which takes a moment. */
export function islandArt(def: IslandDef): IslandArt {
  let a = art.get(def)
  if (!a) {
    const still = buildIsland(def, 0)
    const swayed = buildIsland(def, 1)
    a = {
      def,
      frames: [renderSprite(still.model, 0, 0, { crease: true }), renderSprite(swayed.model, 0, 0, { crease: true })],
      shadow: renderShadow(still.model, 0, 0),
      lamp: still.lamp ? { x: Math.round(still.lamp.u), y: Math.round(still.lamp.v * CY - still.lamp.z * CZ) } : undefined,
    }
    art.set(def, a)
  }
  return a
}
