import { ISO_Y } from '../seaSim'

/**
 * Tiny voxel models and the renderer that turns them into pixel-art sprites.
 *
 * Every object on the sea (ships, buoys, islands, clouds) is a voxel model drawn through the same
 * camera and the same sun, so the whole scene shares one perspective, one light and one outline rule.
 * Sprites come out as palette slots, not colours: `slot = material * 4 + tone + 1`. The caller picks
 * the colours when it draws, which lets every ship share cached sprites and still fly its own colours.
 *
 * Model axes: u = toward the bow, v = to starboard, z = up. One voxel is one pixel.
 * World axes: x = screen right, y = toward the viewer along the sea, z = up.
 */

export type Vec3 = [number, number, number]

/** How much the sea plane is squashed vertically on screen. */
export const CY = ISO_Y
/** Screen pixels per unit of height. */
export const CZ = 1

const DL = Math.hypot(CZ, CY)
/** Direction a view ray travels, away from the camera. */
const RAY_Y = -CZ / DL
const RAY_Z = -CY / DL

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/** Unit vector pointing at the sun: high, from the left and a little behind the scene. */
export const SUN: Vec3 = normalize([-0.5, -0.22, 0.84])

/** Where the shadow of a point `height` above the sea lands, as a screen offset. */
export function shadowOffset(height: number): { x: number; y: number } {
  return { x: (-SUN[0] / SUN[2]) * height, y: (-SUN[1] / SUN[2]) * height * CY }
}

export const SLOT_OUTLINE = 255
export const SLOT_CREASE = 254

/** Thin sheets (sails, flags) are lit on whichever side faces the camera. */
export const F_TWO_SIDED = 1
/** The voxel carries its own normal instead of one worked out from its neighbours. */
export const F_EXPLICIT = 2
/** Never drawn, but still blocks sunlight. Used so crisp spar lines cast shadows. */
export const F_SHADOW_ONLY = 4
/** Drawn, but casts no shadow. */
export const F_NO_CAST = 8
/** Always drawn in one tone, whatever the light. */
export const fixedTone = (tone: 0 | 1 | 2 | 3): number => (tone + 1) << 4

/** A spar or rope: drawn as a clean one-pixel line after the voxels, so it never breaks up when the ship turns. */
export interface Line3 {
  a: Vec3
  b: Vec3
  slot: number
  width: 1 | 2
}

export interface Sprite {
  w: number
  h: number
  /** The pixel the model's origin (on the waterline) lands on. */
  ox: number
  oy: number
  slot: Uint8Array
  /** Height of each pixel above the sea, so a sprite can be clipped at the waterline as it bobs or sinks. */
  z: Int8Array
  /** Marks the outline pixels on the outside of the shape (not the ones in gaps between its parts). Worked out when first needed. */
  rim?: Uint8Array
}

/** The outline pixels that face open water rather than a gap inside the sprite. */
export function spriteRim(sp: Sprite): Uint8Array {
  if (sp.rim) return sp.rim
  const { w, h, slot } = sp
  // Flood the empty space in from the border; outline pixels the flood touches are on the outside.
  const open = new Uint8Array(w * h)
  const rim = new Uint8Array(w * h)
  const stack: number[] = []
  const visit = (at: number): void => {
    if (open[at]) return
    if (slot[at] === 0) {
      open[at] = 1
      stack.push(at)
    } else if (slot[at] === SLOT_OUTLINE) {
      rim[at] = 1
    }
  }
  for (let x = 0; x < w; x++) {
    visit(x)
    visit((h - 1) * w + x)
  }
  for (let y = 0; y < h; y++) {
    visit(y * w)
    visit(y * w + w - 1)
  }
  while (stack.length) {
    const at = stack.pop()!
    const x = at % w
    if (x > 0) visit(at - 1)
    if (x < w - 1) visit(at + 1)
    if (at >= w) visit(at - w)
    if (at < (h - 1) * w) visit(at + w)
  }
  sp.rim = rim
  return rim
}

export interface ShadowSprite {
  w: number
  h: number
  ox: number
  oy: number
  mask: Uint8Array
}

export class VoxelModel {
  readonly nu: number
  readonly nv: number
  readonly nz: number
  readonly mat: Uint8Array
  readonly flags: Uint8Array
  readonly nrm: Float32Array
  readonly lines: Line3[] = []
  private lo: Vec3 = [Infinity, Infinity, Infinity]
  private hi: Vec3 = [-Infinity, -Infinity, -Infinity]

  constructor(
    readonly u0: number,
    readonly v0: number,
    readonly z0: number,
    u1: number,
    v1: number,
    z1: number,
  ) {
    this.nu = u1 - u0 + 1
    this.nv = v1 - v0 + 1
    this.nz = z1 - z0 + 1
    const n = this.nu * this.nv * this.nz
    this.mat = new Uint8Array(n)
    this.flags = new Uint8Array(n)
    this.nrm = new Float32Array(n * 3)
  }

  index(u: number, v: number, z: number): number {
    const iu = Math.round(u) - this.u0
    const iv = Math.round(v) - this.v0
    const iz = Math.round(z) - this.z0
    if (iu < 0 || iv < 0 || iz < 0 || iu >= this.nu || iv >= this.nv || iz >= this.nz) return -1
    return (iz * this.nv + iv) * this.nu + iu
  }

  get(u: number, v: number, z: number): number {
    const i = this.index(u, v, z)
    return i < 0 ? 0 : this.mat[i]
  }

  set(u: number, v: number, z: number, mat: number, flags = 0, normal?: Vec3): void {
    const i = this.index(u, v, z)
    if (i < 0) return
    this.mat[i] = mat
    this.flags[i] = normal ? flags | F_EXPLICIT : flags
    if (normal) {
      this.nrm[i * 3] = normal[0]
      this.nrm[i * 3 + 1] = normal[1]
      this.nrm[i * 3 + 2] = normal[2]
    }
    if (mat) this.grow(Math.round(u), Math.round(v), Math.round(z))
  }

  /** Sets a voxel only where nothing is there yet. */
  add(u: number, v: number, z: number, mat: number, flags = 0, normal?: Vec3): void {
    if (this.get(u, v, z) === 0) this.set(u, v, z, mat, flags, normal)
  }

  clear(u: number, v: number, z: number): void {
    const i = this.index(u, v, z)
    if (i >= 0) {
      this.mat[i] = 0
      this.flags[i] = 0
    }
  }

  box(u0: number, v0: number, z0: number, u1: number, v1: number, z1: number, mat: number, flags = 0): void {
    for (let z = z0; z <= z1; z++) for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) this.set(u, v, z, mat, flags)
  }

  /** Fills every voxel whose centre passes `inside`, within the given box. */
  fill(
    u0: number,
    v0: number,
    z0: number,
    u1: number,
    v1: number,
    z1: number,
    inside: (u: number, v: number, z: number) => number,
    flags = 0,
  ): void {
    for (let z = z0; z <= z1; z++)
      for (let v = v0; v <= v1; v++)
        for (let u = u0; u <= u1; u++) {
          const mat = inside(u, v, z)
          if (mat) this.set(u, v, z, mat, flags)
        }
  }

  /** A solid run of voxels between two points. */
  rod(a: Vec3, b: Vec3, mat: number, flags = 0): void {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * 2))
    for (let k = 0; k <= n; k++) {
      const t = k / n
      this.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, mat, flags)
    }
  }

  /** A mast, yard or rope: a crisp drawn line, plus invisible voxels along it so it still casts a shadow. */
  spar(a: Vec3, b: Vec3, slot: number, width: 1 | 2 = 1, shadow = true): void {
    this.lines.push({ a, b, slot, width })
    for (const p of [a, b]) this.grow(Math.round(p[0]), Math.round(p[1]), Math.round(p[2]))
    if (!shadow) return
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * 2))
    for (let k = 0; k <= n; k++) {
      const t = k / n
      this.add(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, 1, F_SHADOW_ONLY)
    }
  }

  /**
   * A thin curved surface such as a sail. `at(s, t)` gives a point for s, t in 0..1; the surface is
   * stamped two voxels thick with its true normal so it has no pinholes and shades smoothly.
   */
  sheet(at: (s: number, t: number) => Vec3 | null, mat: (s: number, t: number) => number, sSteps: number, tSteps: number): void {
    const e = 0.01
    for (let i = 0; i <= sSteps; i++) {
      for (let j = 0; j <= tSteps; j++) {
        const s = i / sSteps
        const t = j / tSteps
        const p = at(s, t)
        if (!p) continue
        const ps = at(Math.min(1, s + e), t) ?? p
        const ps0 = at(Math.max(0, s - e), t) ?? p
        const pt = at(s, Math.min(1, t + e)) ?? p
        const pt0 = at(s, Math.max(0, t - e)) ?? p
        const a: Vec3 = [ps[0] - ps0[0], ps[1] - ps0[1], ps[2] - ps0[2]]
        const b: Vec3 = [pt[0] - pt0[0], pt[1] - pt0[1], pt[2] - pt0[2]]
        const n = normalize([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]])
        const m = mat(s, t)
        this.set(p[0], p[1], p[2], m, F_TWO_SIDED, n)
        this.add(p[0] + n[0] * 0.55, p[1] + n[1] * 0.55, p[2] + n[2] * 0.55, m, F_TWO_SIDED, n)
      }
    }
  }

  private grow(u: number, v: number, z: number): void {
    if (u < this.lo[0]) this.lo[0] = u
    if (v < this.lo[1]) this.lo[1] = v
    if (z < this.lo[2]) this.lo[2] = z
    if (u > this.hi[0]) this.hi[0] = u
    if (v > this.hi[1]) this.hi[1] = v
    if (z > this.hi[2]) this.hi[2] = z
  }

  /** Tight box around everything in the model, padded by half a voxel. */
  bounds(): { lo: Vec3; hi: Vec3 } {
    if (this.lo[0] > this.hi[0]) return { lo: [0, 0, 0], hi: [0, 0, 0] }
    return {
      lo: [this.lo[0] - 0.5, this.lo[1] - 0.5, this.lo[2] - 0.5],
      hi: [this.hi[0] + 0.5, this.hi[1] + 0.5, this.hi[2] + 0.5],
    }
  }

  /**
   * A copy of this model tipped bow-up by `angle` radians around the point (pivotU, pivotZ). Used to
   * pose wrecks going down by the stern.
   */
  pitched(angle: number, pivotU = 0, pivotZ = 0): VoxelModel {
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const out = new VoxelModel(this.u0, this.v0, this.z0 - 8, this.u0 + this.nu - 1, this.v0 + this.nv - 1, this.z0 + this.nz + 7)
    for (let z = out.z0; z < out.z0 + out.nz; z++) {
      for (let u = out.u0; u < out.u0 + out.nu; u++) {
        const du = u - pivotU
        const dz = z - pivotZ
        const su = du * c + dz * s + pivotU
        const sz = -du * s + dz * c + pivotZ
        for (let v = out.v0; v < out.v0 + out.nv; v++) {
          const i = this.index(su, v, sz)
          if (i < 0 || !this.mat[i] || this.flags[i] & F_SHADOW_ONLY) continue
          out.set(u, v, z, this.mat[i], this.flags[i] & ~F_EXPLICIT)
        }
      }
    }
    const turn = (p: Vec3): Vec3 => {
      const du = p[0] - pivotU
      const dz = p[2] - pivotZ
      return [du * c - dz * s + pivotU, p[1], du * s + dz * c + pivotZ]
    }
    for (const ln of this.lines) out.spar(turn(ln.a), turn(ln.b), ln.slot, ln.width, false)
    return out
  }

  private solid(i: number): boolean {
    return this.mat[i] !== 0 && (this.flags[i] & (F_TWO_SIDED | F_SHADOW_ONLY)) === 0
  }

  /** Works out a smooth outward normal for every surface voxel that doesn't carry its own. Call once when built. */
  finish(): this {
    const { nu, nv, nz, mat, flags, nrm } = this
    const R = 2
    for (let z = 0; z < nz; z++) {
      for (let v = 0; v < nv; v++) {
        for (let u = 0; u < nu; u++) {
          const i = (z * nv + v) * nu + u
          if (!mat[i] || flags[i] & (F_EXPLICIT | F_SHADOW_ONLY)) continue
          let x = 0
          let y = 0
          let w = 0
          for (let dz = -R; dz <= R; dz++) {
            const zz = z + dz
            if (zz < 0 || zz >= nz) continue
            for (let dv = -R; dv <= R; dv++) {
              const vv = v + dv
              if (vv < 0 || vv >= nv) continue
              for (let du = -R; du <= R; du++) {
                const uu = u + du
                if (uu < 0 || uu >= nu) continue
                if (this.solid((zz * nv + vv) * nu + uu)) {
                  x -= du
                  y -= dv
                  w -= dz
                }
              }
            }
          }
          const l = Math.hypot(x, y, w)
          if (l < 0.75) {
            // A lone voxel or thin pole has no "outside"; light it as if it faced up and toward the viewer.
            nrm[i * 3] = -0.2
            nrm[i * 3 + 1] = 0.25
            nrm[i * 3 + 2] = 0.95
          } else {
            nrm[i * 3] = x / l
            nrm[i * 3 + 1] = y / l
            nrm[i * 3 + 2] = w / l
          }
        }
      }
    }
    return this
  }
}

export interface RenderOptions {
  /** Dark one-pixel outline around the silhouette. */
  outline?: boolean
  /** Darker contact line where one part sits well in front of another. */
  crease?: boolean
  /** Height of the axis the model rolls around when it heels. */
  pivotZ?: number
}

const STEP = 0.3
const SHADOW_STEP = 0.45

interface Frame {
  ch: number
  sh: number
  cr: number
  sr: number
  zp: number
}

function toWorld(f: Frame, u: number, v: number, z: number, out: Vec3): void {
  const zr = z - f.zp
  const v2 = v * f.cr - zr * f.sr
  out[0] = u * f.ch - v2 * f.sh
  out[1] = u * f.sh + v2 * f.ch
  out[2] = v * f.sr + zr * f.cr + f.zp
}

function dirToModel(f: Frame, x: number, y: number, z: number): Vec3 {
  const u = x * f.ch + y * f.sh
  const v2 = -x * f.sh + y * f.ch
  return [u, v2 * f.cr + z * f.sr, -v2 * f.sr + z * f.cr]
}

/** Draws a model as seen by the sea camera, turned to `heading` and rolled by `heel` (both in radians). */
export function renderSprite(m: VoxelModel, heading: number, heel: number, opts: RenderOptions = {}): Sprite {
  const f: Frame = { ch: Math.cos(heading), sh: Math.sin(heading), cr: Math.cos(heel), sr: Math.sin(heel), zp: opts.pivotZ ?? 1.5 }
  const { lo, hi } = m.bounds()
  const p: Vec3 = [0, 0, 0]

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let topZ = -Infinity
  for (let c = 0; c < 8; c++) {
    toWorld(f, c & 1 ? hi[0] : lo[0], c & 2 ? hi[1] : lo[1], c & 4 ? hi[2] : lo[2], p)
    const sy = p[1] * CY - p[2] * CZ
    if (p[0] < minX) minX = p[0]
    if (p[0] > maxX) maxX = p[0]
    if (sy < minY) minY = sy
    if (sy > maxY) maxY = sy
    if (p[2] > topZ) topZ = p[2]
  }
  topZ += 1
  const pad = 2
  const ox = Math.ceil(-minX) + pad
  const oy = Math.ceil(-minY) + pad
  const w = ox + Math.ceil(maxX) + pad + 1
  const h = oy + Math.ceil(maxY) + pad + 1

  const slot = new Uint8Array(w * h)
  const zbuf = new Int8Array(w * h)
  const near = new Float32Array(w * h).fill(-1e9)
  const sheet = new Uint8Array(w * h)

  const { u0, v0, z0, nu, nv, nz, mat, flags, nrm } = m
  const [du, dv, dz] = dirToModel(f, 0, RAY_Y, RAY_Z)
  const [lu, lv, lz] = dirToModel(f, SUN[0], SUN[1], SUN[2])
  const n: Vec3 = [0, 0, 0]

  for (let py = 0; py < h; py++) {
    const wy0 = (py - oy + topZ * CZ) / CY
    for (let px = 0; px < w; px++) {
      const wx = px - ox
      // Ray origin in model space.
      const ru = wx * f.ch + wy0 * f.sh
      const rv2 = -wx * f.sh + wy0 * f.ch
      const rz = topZ - f.zp
      const ou = ru
      const ov = rv2 * f.cr + rz * f.sr
      const oz = -rv2 * f.sr + rz * f.cr + f.zp

      // Clip the ray to the model's box.
      let t0 = 0
      let t1 = Infinity
      let miss = false
      for (let axis = 0; axis < 3; axis++) {
        const o = axis === 0 ? ou : axis === 1 ? ov : oz
        const d = axis === 0 ? du : axis === 1 ? dv : dz
        if (Math.abs(d) < 1e-9) {
          if (o < lo[axis] || o > hi[axis]) miss = true
        } else {
          const a = (lo[axis] - o) / d
          const b = (hi[axis] - o) / d
          t0 = Math.max(t0, Math.min(a, b))
          t1 = Math.min(t1, Math.max(a, b))
        }
      }
      if (miss || t0 > t1) continue

      for (let t = t0 + 0.02; t <= t1; t += STEP) {
        const iu = Math.round(ou + du * t) - u0
        const iv = Math.round(ov + dv * t) - v0
        const iz = Math.round(oz + dz * t) - z0
        if (iu < 0 || iv < 0 || iz < 0 || iu >= nu || iv >= nv || iz >= nz) continue
        const i = (iz * nv + iv) * nu + iu
        const mm = mat[i]
        if (!mm) continue
        const fl = flags[i]
        if (fl & F_SHADOW_ONLY) continue

        // Normal in world space, flipped toward the camera for thin sheets.
        let mu = nrm[i * 3]
        let mv = nrm[i * 3 + 1]
        let mz = nrm[i * 3 + 2]
        toWorldDir(f, mu, mv, mz, n)
        if (fl & F_TWO_SIDED && n[1] * -RAY_Y + n[2] * -RAY_Z < 0) {
          n[0] = -n[0]
          n[1] = -n[1]
          n[2] = -n[2]
          mu = -mu
          mv = -mv
          mz = -mz
        }

        let tone: number
        const fixed = fl >> 4
        if (fixed) {
          tone = fixed - 1
        } else {
          const lit = n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2]
          const thin = (fl & F_TWO_SIDED) !== 0
          // Canvas glows whichever side the sun is on: sails only go dark where something shades them.
          if (thin) tone = Math.abs(lit) > 0.45 ? 3 : 2
          else tone = lit > 0.9 ? 3 : lit > 0.3 ? 2 : lit > -0.35 ? 1 : 0

          // Walk toward the sun; anything in the way puts this pixel in shade. A sail starts the walk
          // from its sunny side and ignores its own cloth for the first few steps.
          const tb = t - STEP * 0.5
          const side = thin && lit < 0 ? -0.9 : 0.9
          let su = ou + du * tb + mu * side
          let sv = ov + dv * tb + mv * side
          let sz = oz + dz * tb + mz * side
          for (let k = 0; k < 140; k++) {
            su += lu * SHADOW_STEP
            sv += lv * SHADOW_STEP
            sz += lz * SHADOW_STEP
            if (su < lo[0] || su >= hi[0] || sv < lo[1] || sv >= hi[1] || sz < lo[2] || sz >= hi[2]) break
            const j = ((Math.round(sz) - z0) * nv + (Math.round(sv) - v0)) * nu + (Math.round(su) - u0)
            if (j === i || !mat[j] || flags[j] & F_NO_CAST) continue
            if (thin && k < 5 && flags[j] & F_TWO_SIDED) continue
            tone = Math.max(thin ? 1 : 0, tone - 1)
            break
          }
        }

        const wz = topZ + RAY_Z * t
        const wy = wy0 + RAY_Y * t
        const at = py * w + px
        slot[at] = mm * 4 + tone + 1
        sheet[at] = fl & F_TWO_SIDED
        zbuf[at] = Math.max(-128, Math.min(127, Math.round(wz)))
        near[at] = wy * -RAY_Y + wz * -RAY_Z
        break
      }
    }
  }

  // Contact lines: a pixel that sits well behind its neighbour gets darkened, so overlapping parts read apart.
  // Cloth against cloth is left alone: a sail seen nearly edge-on would otherwise turn into stripes.
  if (opts.crease) {
    const T = 3.6
    const mark = new Uint8Array(w * h)
    const behind = (at: number, other: number): boolean =>
      slot[other] !== 0 && near[other] - near[at] > T && !(sheet[at] && sheet[other])
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const at = y * w + x
        if (!slot[at]) continue
        if (behind(at, at - 1) || behind(at, at + 1) || behind(at, at - w) || behind(at, at + w)) mark[at] = 1
      }
    }
    for (let at = 0; at < mark.length; at++) if (mark[at]) slot[at] = SLOT_CREASE
  }

  // Outline: every empty pixel touching the silhouette.
  if (opts.outline) {
    const filled = slot.slice()
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = y * w + x
        if (filled[at]) continue
        let zz = -200
        if (x > 0 && filled[at - 1]) zz = Math.max(zz, zbuf[at - 1])
        if (x < w - 1 && filled[at + 1]) zz = Math.max(zz, zbuf[at + 1])
        if (y > 0 && filled[at - w]) zz = Math.max(zz, zbuf[at - w])
        if (y < h - 1 && filled[at + w]) zz = Math.max(zz, zbuf[at + w])
        if (zz > -200) {
          slot[at] = SLOT_OUTLINE
          zbuf[at] = zz
        }
      }
    }
  }

  // Spars and ropes, drawn as clean lines with a depth test against the voxels.
  const a: Vec3 = [0, 0, 0]
  const b: Vec3 = [0, 0, 0]
  for (const ln of m.lines) {
    toWorld(f, ln.a[0], ln.a[1], ln.a[2], a)
    toWorld(f, ln.b[0], ln.b[1], ln.b[2], b)
    const x0 = Math.round(a[0] + ox)
    const y0 = Math.round(a[1] * CY - a[2] * CZ + oy)
    const x1 = Math.round(b[0] + ox)
    const y1 = Math.round(b[1] * CY - b[2] * CZ + oy)
    const na = a[1] * -RAY_Y + a[2] * -RAY_Z
    const nb = b[1] * -RAY_Y + b[2] * -RAY_Z
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
    for (let k = 0; k <= steps; k++) {
      const t = steps ? k / steps : 0
      const y = Math.round(y0 + (y1 - y0) * t)
      const nr = na + (nb - na) * t
      const zz = Math.round(a[2] + (b[2] - a[2]) * t)
      for (let wdt = 0; wdt < ln.width; wdt++) {
        const x = Math.round(x0 + (x1 - x0) * t) + wdt
        if (x < 0 || y < 0 || x >= w || y >= h) continue
        const at = y * w + x
        if (slot[at] && slot[at] !== SLOT_OUTLINE && nr < near[at] - 0.4) continue
        slot[at] = ln.slot
        zbuf[at] = Math.max(-128, Math.min(127, zz))
        if (nr > near[at]) near[at] = nr
      }
    }
  }

  return { w, h, ox, oy, slot, z: zbuf }
}

function toWorldDir(f: Frame, u: number, v: number, z: number, out: Vec3): void {
  const v2 = v * f.cr - z * f.sr
  out[0] = u * f.ch - v2 * f.sh
  out[1] = u * f.sh + v2 * f.ch
  out[2] = v * f.sr + z * f.cr
}

/** The shape a model's shadow makes on the sea. */
export function renderShadow(m: VoxelModel, heading: number, heel: number, pivotZ = 1.5): ShadowSprite {
  const f: Frame = { ch: Math.cos(heading), sh: Math.sin(heading), cr: Math.cos(heel), sr: Math.sin(heel), zp: pivotZ }
  const { lo, hi } = m.bounds()
  const p: Vec3 = [0, 0, 0]
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let c = 0; c < 8; c++) {
    toWorld(f, c & 1 ? hi[0] : lo[0], c & 2 ? hi[1] : lo[1], c & 4 ? hi[2] : lo[2], p)
    const hgt = Math.max(0, p[2])
    const gx = p[0] - (SUN[0] / SUN[2]) * hgt
    const gy = (p[1] - (SUN[1] / SUN[2]) * hgt) * CY
    if (gx < minX) minX = gx
    if (gx > maxX) maxX = gx
    if (gy < minY) minY = gy
    if (gy > maxY) maxY = gy
  }
  const ox = Math.ceil(-minX) + 1
  const oy = Math.ceil(-minY) + 1
  const w = ox + Math.ceil(maxX) + 2
  const h = oy + Math.ceil(maxY) + 2
  const mask = new Uint8Array(w * h)

  const { u0, v0, z0, nu, nv, nz, mat, flags } = m
  const [lu, lv, lz] = dirToModel(f, SUN[0], SUN[1], SUN[2])
  for (let py = 0; py < h; py++) {
    const wy = (py - oy) / CY
    for (let px = 0; px < w; px++) {
      const wx = px - ox
      // The point on the sea under this pixel, in model space.
      const ru = wx * f.ch + wy * f.sh
      const rv2 = -wx * f.sh + wy * f.ch
      const rz = -f.zp
      let su = ru
      let sv = rv2 * f.cr + rz * f.sr
      let sz = -rv2 * f.sr + rz * f.cr + f.zp
      for (let k = 0; k < 200; k++) {
        su += lu * SHADOW_STEP
        sv += lv * SHADOW_STEP
        sz += lz * SHADOW_STEP
        if (sz > hi[2]) break
        if (su < lo[0] || su > hi[0] || sv < lo[1] || sv > hi[1] || sz < lo[2]) continue
        const iu = Math.round(su) - u0
        const iv = Math.round(sv) - v0
        const iz = Math.round(sz) - z0
        if (iu < 0 || iv < 0 || iz < 0 || iu >= nu || iv >= nv || iz >= nz) continue
        const j = (iz * nv + iv) * nu + iu
        if (mat[j] && !(flags[j] & (F_NO_CAST | F_SHADOW_ONLY))) {
          mask[py * w + px] = 1
          break
        }
      }
    }
  }
  // Keep only the broad shapes: thin slivers from spars and rails read as scratches on the water.
  const core = new Uint8Array(w * h)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const at = y * w + x
      if (mask[at] && mask[at - 1] && mask[at + 1] && mask[at - w] && mask[at + w]) core[at] = 1
    }
  }
  const open = new Uint8Array(w * h)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const at = y * w + x
      if (core[at] || core[at - 1] || core[at + 1] || core[at - w] || core[at + w]) open[at] = 1
    }
  }
  return { w, h, ox, oy, mask: open }
}
