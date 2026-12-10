import { pack } from './color'
import { ISLANDS, islandReach, shoreDistance, type IslandDef } from './islands'
import { fbm2, hash2, valueNoise } from './noise'
import { SEA } from './palette'
import { shade, type Surface } from './surface'
import { CY } from './voxel'

/**
 * The sea itself. It is a chart of flat colour: a few calm depth zones with clean edges, paler
 * shallows around each island and a faint dotted rhumb grid. None of that moves, so it is drawn once
 * per 128-pixel tile and kept. The only things that animate are a scattering of small wave marks and
 * the foam along the shores.
 */

export const TILE = 128

/** Depth bands from deepest to shallowest. */
const BAND_RGB = [SEA.deep2, SEA.deep1, SEA.base, SEA.lite, SEA.shallow, SEA.shoal]
export const BAND: readonly number[] = BAND_RGB.map(pack)
const GRID: readonly number[] = BAND.map((c, i) => (i >= 4 ? c : shade(c, pack(SEA.deep2), i === 0 ? 0.5 : 0.34)))
/** One step lighter than each band, for wave marks. */
const MARK: readonly number[] = [BAND[1], BAND[2], BAND[3], pack(SEA.shallow), pack(SEA.shoal), pack(SEA.foamSoft)]

const FOAM = pack(SEA.foam)
const FOAM_SOFT = pack(SEA.foamSoft)

const GRID_STEP = 48
const FIELD = 0.004

function openSea(wx: number, wy: number): number {
  return fbm2(wx * FIELD + 3.7, (wy / CY) * FIELD - 1.9)
}

function bandOf(n: number): number {
  return n < 0.34 ? 0 : n < 0.45 ? 1 : n < 0.67 ? 2 : 3
}

function shoreBand(wx: number, wy: number, islands: readonly IslandDef[], band: number): number {
  for (const isl of islands) {
    const d = shoreDistance(isl, wx, wy)
    if (d > 46) continue
    const w = d + (valueNoise(wx * 0.045 + isl.seed * 11, (wy / CY) * 0.045) - 0.5) * 7
    const b = w < 7 ? 5 : w < 16 ? 4 : w < 28 ? 3 : w < 40 ? 2 : 0
    if (b > band) band = b
  }
  return band
}

/** Which depth band a point of the sea is in: 0 is the deepest, 5 the shoals around an island. */
export function seaBand(wx: number, wy: number): number {
  return shoreBand(wx, wy, ISLANDS, bandOf(openSea(wx, wy)))
}

function buildTile(tx: number, ty: number): Uint32Array {
  const px = new Uint32Array(TILE * TILE)
  const x0 = tx * TILE
  const y0 = ty * TILE
  const near = ISLANDS.filter((isl) => {
    const reach = islandReach(isl) + 50
    return isl.wx + reach > x0 && isl.wx - reach < x0 + TILE && isl.wy + reach > y0 && isl.wy - reach < y0 + TILE
  })

  // The open-sea field is smooth, so it is sampled every few pixels and blended in between.
  const L = 4
  const n = TILE / L + 1
  const lattice = new Float32Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) lattice[j * n + i] = openSea(x0 + i * L, y0 + j * L)

  for (let y = 0; y < TILE; y++) {
    const j = Math.floor(y / L)
    const fy = (y - j * L) / L
    const wy = y0 + y
    for (let x = 0; x < TILE; x++) {
      const i = Math.floor(x / L)
      const fx = (x - i * L) / L
      const a = lattice[j * n + i]
      const b = lattice[j * n + i + 1]
      const c = lattice[(j + 1) * n + i]
      const d = lattice[(j + 1) * n + i + 1]
      let band = bandOf(a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy)
      const wx = x0 + x
      if (near.length) band = shoreBand(wx, wy, near, band)

      // Dotted rhumb lines running along both diagonals of the sea plane.
      const half = Math.floor(wx / 2)
      const onGrid = (wx & 3) === 0 && (mod(wy - half, GRID_STEP) === 0 || mod(wy + half, GRID_STEP) === 0)
      px[y * TILE + x] = onGrid ? GRID[band] : BAND[band]
    }
  }
  return px
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n
}

export class SeaTiles {
  private tiles = new Map<string, Uint32Array>()

  private tile(tx: number, ty: number): Uint32Array {
    const key = `${tx},${ty}`
    let t = this.tiles.get(key)
    if (t) {
      // Re-insert so the map stays ordered by last use.
      this.tiles.delete(key)
    } else {
      t = buildTile(tx, ty)
      if (this.tiles.size > 360) {
        const oldest = this.tiles.keys().next().value
        if (oldest !== undefined) this.tiles.delete(oldest)
      }
    }
    this.tiles.set(key, t)
    return t
  }

  /** Fills the surface with the stretch of sea whose top-left corner is the world point (originX, originY). */
  draw(s: Surface, originX: number, originY: number): void {
    const tx0 = Math.floor(originX / TILE)
    const ty0 = Math.floor(originY / TILE)
    const tx1 = Math.floor((originX + s.w - 1) / TILE)
    const ty1 = Math.floor((originY + s.h - 1) / TILE)
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const t = this.tile(tx, ty)
        const left = tx * TILE - originX
        const top = ty * TILE - originY
        const xa = Math.max(0, -left)
        const xb = Math.min(TILE, s.w - left)
        const ya = Math.max(0, -top)
        const yb = Math.min(TILE, s.h - top)
        for (let y = ya; y < yb; y++) {
          s.px.set(t.subarray(y * TILE + xa, y * TILE + xb), (top + y) * s.w + left + xa)
        }
      }
    }
  }
}

// ---- Wave marks -------------------------------------------------------------

const CELL_W = 34
const CELL_H = 22
const WAVE_LIFE = 7

/** Each mark is a few pixels of lighter water, drawn as [dx, dy, length] runs. It swells, holds and breaks up. */
const WAVE_FRAMES: readonly (readonly (readonly [number, number, number])[])[] = [
  [[2, 0, 2]],
  [
    [1, 0, 4],
    [0, 1, 1],
    [5, 1, 1],
  ],
  [
    [1, 0, 5],
    [0, 1, 1],
    [6, 1, 1],
  ],
  [
    [1, 0, 2],
    [5, 0, 1],
    [0, 1, 1],
  ],
  [[2, 0, 1]],
]

function lighter(c: number): number {
  for (let i = 0; i < 4; i++) if (BAND[i] === c) return MARK[i]
  return 0
}

/** Scatters the small moving wave marks over open water. `t` is seconds. */
export function drawWaveMarks(s: Surface, originX: number, originY: number, t: number): void {
  const cx0 = Math.floor(originX / CELL_W) - 1
  const cy0 = Math.floor(originY / CELL_H) - 1
  const cx1 = Math.floor((originX + s.w) / CELL_W)
  const cy1 = Math.floor((originY + s.h) / CELL_H)
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const r = hash2(cx * 3 + 1, cy * 5 - 2)
      if (r > 0.62) continue
      const age = (t + hash2(cx - 9, cy + 4) * WAVE_LIFE * 3) % (WAVE_LIFE * 1.6)
      if (age >= WAVE_LIFE) continue
      const k = age / WAVE_LIFE
      const frame = k < 0.1 ? 0 : k < 0.25 ? 1 : k < 0.7 ? 2 : k < 0.88 ? 3 : 4
      // Marks slide slowly downwind as they live.
      const x = cx * CELL_W + Math.floor(hash2(cx + 17, cy - 3) * (CELL_W - 8)) + Math.floor(age * 0.9) - originX
      const y = cy * CELL_H + Math.floor(hash2(cx - 5, cy + 23) * (CELL_H - 3)) - originY
      for (const [dx, dy, len] of WAVE_FRAMES[frame]) {
        const yy = y + dy
        if (yy < 0 || yy >= s.h) continue
        for (let i = 0; i < len; i++) {
          const xx = x + dx + i
          if (xx < 0 || xx >= s.w) continue
          const at = yy * s.w + xx
          const c = lighter(s.px[at])
          if (c) s.px[at] = c
        }
      }
    }
  }
}

// ---- Shore foam -------------------------------------------------------------

export interface ShoreMap {
  /** Offset of the map's top-left corner from the island's centre. */
  x0: number
  y0: number
  w: number
  h: number
  /** Distance from the shoreline for every pixel of water near the island; large where there's no foam to draw. */
  dist: Float32Array
  /** Angle of each pixel around the island, so foam can travel along the shore. */
  angle: Float32Array
}

const FOAM_REACH = 9

export function buildShoreMap(isl: IslandDef): ShoreMap {
  const rx = Math.ceil(isl.r * 1.35 + FOAM_REACH + 4)
  const ry = Math.ceil((isl.r * 1.35 + FOAM_REACH + 4) * CY * 1.2)
  const w = rx * 2 + 1
  const h = ry * 2 + 1
  const dist = new Float32Array(w * h).fill(99)
  const angle = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - rx
      const dy = y - ry
      const d = shoreDistance(isl, isl.wx + dx, isl.wy + dy)
      if (d < -1.5 || d > FOAM_REACH) continue
      dist[y * w + x] = d
      angle[y * w + x] = Math.atan2(dy / CY, dx)
    }
  }
  return { x0: -rx, y0: -ry, w, h, dist, angle }
}

/** Foam along an island's shore: a broken white line at the sand, and a soft line that washes in and out. */
export function drawShoreFoam(s: Surface, isl: IslandDef, map: ShoreMap, sx: number, sy: number, t: number): void {
  const left = sx + map.x0
  const top = sy + map.y0
  if (left >= s.w || top >= s.h || left + map.w <= 0 || top + map.h <= 0) return
  const xa = Math.max(0, -left)
  const xb = Math.min(map.w, s.w - left)
  const ya = Math.max(0, -top)
  const yb = Math.min(map.h, s.h - top)
  const seed = isl.seed * 5
  for (let y = ya; y < yb; y++) {
    for (let x = xa; x < xb; x++) {
      const at = y * map.w + x
      const d = map.dist[at]
      if (d > FOAM_REACH) continue
      const a = map.angle[at]
      const dst = (top + y) * s.w + left + x
      if (d < 1.7) {
        if (Math.sin(a * 9 + t * 0.35 + seed) + 0.6 * Math.sin(a * 17 - t * 0.5) > -0.75) s.px[dst] = FOAM
        continue
      }
      const reach = 4.6 + 2.4 * Math.sin(t * 0.8 + a * 3 + seed)
      if (Math.abs(d - reach) < 0.72 && Math.sin(a * 13 - t * 0.3 + seed) + 0.5 * Math.sin(a * 29 + t * 0.2) > -0.2) {
        s.px[dst] = reach < 3.4 ? FOAM : FOAM_SOFT
      }
    }
  }
}
