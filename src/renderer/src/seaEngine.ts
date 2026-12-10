import type { Project, Stage, Status, XY } from '../../shared/types'
import { canSail, ISO_Y, projectToVesselInput, SeaSimulator, type SplashEvent, type VesselInput } from './seaSim'
import { CLOUD_LUT, CLOUD_SHAPES, cloudArt } from './gfx/clouds'
import { pack } from './gfx/color'
import { islandArt, ISLANDS, type IslandDef } from './gfx/islands'
import { hash2, hashString } from './gfx/noise'
import { ACCENTS, GOLD, liveryLut, SCENERY_LUT, SEA, type Livery, type Lut } from './gfx/palette'
import { buildShoreMap, drawShoreFoam, drawWaveMarks, SeaTiles, type ShoreMap } from './gfx/sea'
import { FRAMES, isAnimated, vesselModel, vesselModelKey, WRECK_POSE } from './gfx/ships'
import { drawShadow, drawSprite, Surface } from './gfx/surface'
import { renderShadow, renderSprite, shadowOffset, type ShadowSprite, type Sprite } from './gfx/voxel'

/**
 * Draws the sea chart and keeps it moving.
 *
 * Everything is drawn onto one grid of sea pixels from flat palette colours. Vessels, islands and
 * clouds are small voxel models turned into sprites by gfx/voxel.ts and kept in a cache; the engine
 * only decides which sprite goes where each frame, and adds the water effects around them.
 */

// ---- Per-project looks ------------------------------------------------------

export interface ShipTraits {
  /** Heading in degrees a vessel rests at when it isn't sailing. */
  heading: number
  /** Index into the accent colours: the colour of its flags, hull band or float. */
  accent: number
  timber: 0 | 1
  /** Offsets this vessel's bobbing and flag flutter from its neighbours'. */
  phase: number
  seed: number
}

/** Three-quarter views show a hull best, so resting vessels pick one of four of them. */
const REST_HEADINGS = [20, 136, 200, 316]

/** A project's stable looks, worked out from its id so they never change between runs. */
export function shipTraits(id: string): ShipTraits {
  const h = hashString(id)
  return {
    heading: REST_HEADINGS[h & 3] + ((h >>> 2) % 24),
    accent: (h >>> 12) % ACCENTS.length,
    timber: ((h >>> 7) & 1) as 0 | 1,
    phase: ((h >>> 16) % 628) / 100,
    seed: h,
  }
}

/** The colours a project's vessel wears: its own accent, and its status told through lamp, flag and weathering. */
export function liveryFor(id: string, stage: Stage, status: Status): Livery {
  const tr = shipTraits(id)
  return {
    accent: tr.accent,
    timber: tr.timber,
    raw: stage === 'building',
    lamp: status === 'dropped' ? 'off' : status === 'blocked' ? 'red' : status === 'paused' ? 'dim' : 'lit',
    redFlag: status === 'blocked',
    wreck: status === 'dropped',
  }
}

// ---- Sprites ----------------------------------------------------------------

interface Art {
  sprite: Sprite
  shadow: ShadowSprite
}

/** Vessels turn in this many steps. Enough that a turn looks smooth, few enough that sprites get reused. */
const HEADINGS = 64
const HEEL_STEP = 0.1
/** Flags and sails move at this many poses a second. */
const ANIM_FPS = 3.2
/** Screen pixels a carried vessel rises per unit of lift in the simulator. */
const LIFT = 1.5
/** Buoys all face the same way so their pennants stream downwind together. */
const BUOY_HEADING = Math.round(((Math.PI + 0.3) / (Math.PI * 2)) * HEADINGS)
const MAX_ART = 900

interface Pose {
  hi: number
  heel: number
  model: string
  art: Art | null
}

function wrapHeading(i: number): number {
  return ((i % HEADINGS) + HEADINGS) % HEADINGS
}

// ---- Colours ----------------------------------------------------------------

const C = {
  foam: pack(SEA.foam),
  foamSoft: pack(SEA.foamSoft),
  shallow: pack(SEA.shallow),
  shadow: pack(SEA.shadow),
  deep: pack(SEA.deep2),
  sunk: pack(SEA.sunk),
  gold: pack(GOLD),
  goldDeep: pack([226, 158, 52]),
  white: pack([255, 255, 246]),
  lampGlow: pack([255, 246, 196]),
  redGlow: pack([255, 170, 140]),
}

// ---- Water effects ----------------------------------------------------------

interface WakeDot {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  n: number
  /** 0 = the V spreading from the bow, 1 = churned water behind the stern. */
  kind: 0 | 1
}

interface SplashRing {
  x: number
  y: number
  r0: number
  r1: number
  age: number
  delay: number
  life: number
}

interface Droplet {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  big: boolean
}

interface Sparkle {
  x: number
  y: number
  z: number
  age: number
  delay: number
  life: number
}

const WAKE_EVERY = 0.085

function mod(a: number, n: number): number {
  return ((a % n) + n) % n
}

/** A dashed ring lying flat on the sea. */
function ring(s: Surface, cx: number, cy: number, r: number, color: number, dash = 0, gap = 0, offset = 0): void {
  const n = Math.max(12, Math.round(r * 5))
  for (let i = 0; i < n; i++) {
    if (dash && mod(i + offset, dash + gap) >= dash) continue
    const a = (i / n) * Math.PI * 2
    s.set(cx + Math.round(Math.cos(a) * r), cy + Math.round(Math.sin(a) * r * ISO_Y), color)
  }
}

/** A little four-pointed glint. */
function twinkle(s: Surface, x: number, y: number, size: number, core: number, arms: number): void {
  for (let k = 1; k <= size; k++) {
    s.set(x - k, y, arms)
    s.set(x + k, y, arms)
    s.set(x, y - k, arms)
    s.set(x, y + k, arms)
  }
  s.set(x, y, core)
}

// ---- Public shapes ----------------------------------------------------------

export interface ChartShip {
  project: Project
  /** Where the vessel is moored: its saved position from layout.json. */
  pos: XY
}

export interface LiveShip {
  project: Project
  /** Where the vessel is right now. Sailing vessels wander around their mooring. */
  pos: XY
  /** Heading in degrees. */
  heading: number
  /** Roll in radians. */
  heel: number
  /** Height above the water while picked up (below zero for a moment after a splash). */
  liftZ: number
  carried: boolean
  falling: boolean
  /** The sea pixel its waterline centre was drawn on, counted from the canvas's top-left corner. */
  sx: number
  sy: number
}

export interface RenderInput {
  ships: ChartShip[]
  /** World coordinate of the canvas's top-left sea pixel. Always whole numbers. */
  originX: number
  originY: number
  selectedId: string | null
  hoverId: string | null
}

interface Draw {
  ship: LiveShip
  art: Art
  lut: Lut
  /** Height above the water in pixels. */
  lift: number
  /** How far the hull sits below its normal waterline, in pixels. */
  down: number
  inAir: boolean
  moving: boolean
  selected: boolean
  hover: boolean
  phase: number
}

/** Radius of the selection ring for each kind of vessel, in sea units. */
export const RING_RADIUS: Record<Stage, number> = { idea: 13, building: 22, shipped: 30 }

export class SeaEngine {
  private sim = new SeaSimulator(ISLANDS)
  private sea = new SeaTiles()
  private shores = new Map<IslandDef, ShoreMap>()
  private arts = new Map<string, Art>()
  private poses = new Map<string, Pose>()
  private stages = new Map<string, Stage>()
  private wakes = new Map<string, WakeDot[]>()
  private rings: SplashRing[] = []
  private drops: Droplet[] = []
  private sparkles: Sparkle[] = []
  private pendingDrops = new Map<string, { pos: XY; stage: Stage }>()
  private wakeClock = 0
  private wakeCount = 0
  private tick = 1.8
  private budget = 0
  private warm = false
  private prefetchAt = 0
  private img: ImageData | null = null
  private surface: Surface | null = null

  /** Starts again from scratch when a different folder is opened. */
  resetAndSeed(ships: ChartShip[]): void {
    this.sim.reset()
    this.wakes.clear()
    this.poses.clear()
    this.stages.clear()
    this.rings.length = 0
    this.drops.length = 0
    this.sparkles.length = 0
    this.warm = false
    const inputs = this.toVesselInputs(ships)
    this.sim.sync(inputs)
    // Sail for a few seconds before the first frame, so ships open with their wakes already behind them.
    for (let i = 0; i < 70; i++) {
      this.sim.step(inputs, 0.05)
      this.stepWakes(ships, 0.05)
    }
    for (const { project } of ships) this.stages.set(project.id, project.stage)
  }

  moveCarriedShip(id: string, pos: XY): void {
    this.sim.moveCarried(id, pos)
  }

  dropInNewShip(id: string, pos: XY, stage: Stage = 'idea'): void {
    if (this.sim.get(id)) this.sim.dropIn(id, pos, stage)
    else this.pendingDrops.set(id, { pos, stage })
  }

  snapShip(id: string, pos: XY): void {
    this.sim.snapToAnchor(id, pos)
  }

  clearWake(id: string): void {
    this.wakes.delete(id)
  }

  /** Where a vessel is right now, or `fallback` if it hasn't been put on the sea yet. */
  livePosition(id: string, fallback: XY): XY {
    const s = this.sim.get(id)
    return s ? { x: s.x, y: s.y } : fallback
  }

  step(ships: ChartShip[], dt: number, options: { hoverId?: string | null; draggingId?: string | null } = {}): void {
    this.tick += dt
    const inputs = this.toVesselInputs(ships)
    if (this.pendingDrops.size > 0) {
      this.sim.sync(inputs)
      for (const [id, drop] of this.pendingDrops) {
        if (this.sim.get(id)) {
          this.sim.dropIn(id, drop.pos, drop.stage)
          this.pendingDrops.delete(id)
        }
      }
    }
    for (const sp of this.sim.step(inputs, dt, options)) this.spawnSplash(sp)
    this.stepWakes(ships, dt)
    this.stepEffects(dt)

    // A project that has just shipped gets a moment of gold.
    for (const { project: p } of ships) {
      const before = this.stages.get(p.id)
      if (before && before !== 'shipped' && p.stage === 'shipped') this.celebrate(p.id)
      this.stages.set(p.id, p.stage)
    }
    if (this.stages.size > ships.length) {
      const alive = new Set(ships.map((s) => s.project.id))
      for (const id of this.stages.keys()) {
        if (!alive.has(id)) {
          this.stages.delete(id)
          this.poses.delete(id)
        }
      }
    }
  }

  private toVesselInputs(ships: ChartShip[]): VesselInput[] {
    return ships.map(({ project, pos }) => {
      const tr = shipTraits(project.id)
      return projectToVesselInput(project, pos, tr.heading, tr.seed)
    })
  }

  private resolveLive(ships: ChartShip[], originX: number, originY: number): LiveShip[] {
    return ships.map(({ project, pos }) => {
      const s = this.sim.get(project.id)
      const at = s ? { x: s.x, y: s.y } : pos
      return {
        project,
        pos: at,
        heading: s ? s.heading : shipTraits(project.id).heading,
        heel: s ? s.heel : 0,
        liftZ: s ? s.liftZ : 0,
        carried: s ? s.carried : false,
        falling: s ? s.falling : false,
        sx: Math.round(at.x) - originX,
        sy: Math.round(at.y) - originY,
      }
    })
  }

  // ---- Effects --------------------------------------------------------------

  private spawnSplash(ev: SplashEvent): void {
    const scale = ev.stage === 'shipped' ? 1.9 : ev.stage === 'building' ? 1.45 : 0.95
    const k = scale * ev.intensity
    this.rings.push(
      { x: ev.x, y: ev.y, r0: 5 * scale, r1: 24 * k, age: 0, delay: 0, life: 0.8 },
      { x: ev.x, y: ev.y, r0: 4 * scale, r1: 17 * k, age: 0, delay: 0.16, life: 0.75 },
    )
    const count = ev.stage === 'shipped' ? 22 : ev.stage === 'building' ? 16 : 10
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (hash2(i, Math.round(ev.x + this.tick * 100)) - 0.5) * 0.5
      const out = (10 + hash2(i + 17, Math.round(ev.y)) * 16) * k
      const up = (26 + hash2(i + 41, Math.round(ev.x)) * 26) * Math.sqrt(k)
      this.drops.push({
        x: ev.x + Math.cos(a) * 4 * scale,
        y: ev.y + Math.sin(a) * 4 * scale * ISO_Y,
        z: 1.5,
        vx: Math.cos(a) * out,
        vy: Math.sin(a) * out * ISO_Y,
        vz: up,
        big: i % 3 === 0 && ev.stage !== 'idea',
      })
    }
  }

  private celebrate(id: string): void {
    const s = this.sim.get(id)
    if (!s) return
    for (let i = 0; i < 18; i++) {
      const a = hash2(i, 91) * Math.PI * 2
      const r = 6 + hash2(i, 37) * 22
      this.sparkles.push({
        x: s.x + Math.cos(a) * r,
        y: s.y + Math.sin(a) * r * ISO_Y,
        z: 4 + hash2(i, 53) * 30,
        age: 0,
        delay: hash2(i, 71) * 0.9,
        life: 0.7 + hash2(i, 13) * 0.5,
      })
    }
  }

  private stepEffects(dt: number): void {
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]
      if (r.delay > 0) {
        r.delay -= dt
        continue
      }
      r.age += dt
      if (r.age >= r.life) this.rings.splice(i, 1)
    }
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i]
      d.x += d.vx * dt
      d.y += d.vy * dt
      d.vz -= 130 * dt
      d.z += d.vz * dt
      if (d.z <= 0) this.drops.splice(i, 1)
    }
    for (let i = this.sparkles.length - 1; i >= 0; i--) {
      const sp = this.sparkles[i]
      if (sp.delay > 0) {
        sp.delay -= dt
        continue
      }
      sp.age += dt
      sp.z += 7 * dt
      if (sp.age >= sp.life) this.sparkles.splice(i, 1)
    }
  }

  private stepWakes(ships: ChartShip[], dt: number): void {
    this.wakeClock += dt
    const emit = this.wakeClock >= WAKE_EVERY
    if (emit) {
      this.wakeClock = 0
      this.wakeCount++
    }

    const alive = new Set<string>()
    for (const { project: p } of ships) {
      alive.add(p.id)
      let list = this.wakes.get(p.id)
      const s = this.sim.get(p.id)
      if (emit && s && canSail(p.stage, p.status) && s.speed > 2 && !s.carried && !s.falling && s.liftZ < 0.8) {
        if (!list) {
          list = []
          this.wakes.set(p.id, list)
        }
        const big = p.stage === 'shipped'
        const rad = (s.heading * Math.PI) / 180
        const fx = Math.cos(rad)
        const fy = Math.sin(rad)
        const power = Math.min(1, s.speed / 12)
        const bow = big ? 11 : 7
        const half = big ? 4.6 : 3.6
        const n = this.wakeCount
        for (const side of [-1, 1]) {
          list.push({
            x: s.x + fx * bow - fy * half * side,
            y: s.y + (fy * bow + fx * half * side) * ISO_Y,
            vx: -fy * side * 9 * power,
            vy: fx * side * 9 * power * ISO_Y,
            age: 0,
            life: (big ? 4.6 : 3.8) * (0.55 + 0.45 * power),
            n,
            kind: 0,
          })
        }
        const stern = big ? -15 : -10
        const jit = (hash2(n, p.id.length) - 0.5) * (big ? 5 : 4)
        list.push({
          x: s.x + fx * stern - fy * jit,
          y: s.y + (fy * stern + fx * jit) * ISO_Y,
          vx: 0,
          vy: 0,
          age: 0,
          life: 0.9 + hash2(n, 3) * 0.9,
          n,
          kind: 1,
        })
      }
      if (!list) continue
      const drag = Math.max(0, 1 - 0.9 * dt)
      for (let i = list.length - 1; i >= 0; i--) {
        const w = list[i]
        w.x += w.vx * dt
        w.y += w.vy * dt
        w.vx *= drag
        w.vy *= drag
        w.age += dt
        if (w.age >= w.life) list.splice(i, 1)
      }
    }
    for (const id of this.wakes.keys()) if (!alive.has(id)) this.wakes.delete(id)
  }

  // ---- Sprites --------------------------------------------------------------

  private artKey(stage: Stage, status: Status, frame: number, hi: number, heel: number): string {
    return `${vesselModelKey(stage, status, frame)}|${hi}|${Math.round(heel * 100)}`
  }

  /** The sprite for a vessel in one pose. If it isn't cached and this frame's budget is spent, returns nothing unless `force`. */
  private art(stage: Stage, status: Status, frame: number, hi: number, heel: number, force: boolean): Art | undefined {
    const key = this.artKey(stage, status, frame, hi, heel)
    let a = this.arts.get(key)
    if (a) {
      this.arts.delete(key)
      this.arts.set(key, a)
      return a
    }
    if (!force && this.budget <= 0) return undefined
    this.budget--
    const model = vesselModel(stage, status, frame)
    const heading = (hi / HEADINGS) * Math.PI * 2
    a = { sprite: renderSprite(model, heading, heel, { outline: true, crease: true }), shadow: renderShadow(model, heading, heel) }
    if (this.arts.size >= MAX_ART) {
      const oldest = this.arts.keys().next().value
      if (oldest !== undefined) this.arts.delete(oldest)
    }
    this.arts.set(key, a)
    return a
  }

  private frameOf(p: Project, tr: ShipTraits): number {
    return isAnimated(p.stage, p.status) ? Math.floor(this.tick * ANIM_FPS + tr.phase) % FRAMES : 0
  }

  private pose(ship: LiveShip, tr: ShipTraits): Draw {
    const p = ship.project
    const dropped = p.status === 'dropped'
    const inAir = ship.carried || ship.falling || ship.liftZ > 0.5
    const model = `${p.stage}|${p.status}`

    let pose = this.poses.get(p.id)
    if (!pose) {
      pose = { hi: -1, heel: 0, model: '', art: null }
      this.poses.set(p.id, pose)
    }

    // Heading and heel move in steps, and only once they are clearly past the last step, so a slow turn doesn't flicker.
    let hi: number
    let heel: number
    if (p.stage === 'idea') {
      hi = BUOY_HEADING
      // Buoys rock gently in the swell; picked up, they swing with the pointer.
      const want = inAir ? ship.heel : dropped ? 0 : Math.sin(this.tick * 1.5 + tr.phase) * 0.15
      heel = Math.abs(want - pose.heel) > HEEL_STEP * 0.62 ? Math.round(want / HEEL_STEP) * HEEL_STEP : pose.heel
    } else {
      const target = (ship.heading / 360) * HEADINGS
      const diff = mod(target - pose.hi + HEADINGS / 2, HEADINGS) - HEADINGS / 2
      hi = pose.hi < 0 || Math.abs(diff) > 0.66 ? wrapHeading(Math.round(target)) : pose.hi
      heel = Math.abs(ship.heel - pose.heel) > HEEL_STEP * 0.62 ? Math.round(ship.heel / HEEL_STEP) * HEEL_STEP : pose.heel
    }
    pose.hi = hi
    pose.heel = heel

    let drawHeel = heel
    let down = 0
    if (dropped) {
      // Abandoned vessels lie over on one side, part under water.
      const wreck = WRECK_POSE[p.stage]
      const flip = (tr.seed & 32) === 0
      drawHeel = flip ? -wreck.heel : wreck.heel
      // A toppled buoy falls to the left or the right; mirroring the heading with the heel keeps the same clear view of it.
      if (wreck.heading !== undefined) hi = wrapHeading(Math.round(((flip ? Math.PI - wreck.heading : wreck.heading) / (Math.PI * 2)) * HEADINGS))
      down = wreck.sink + (Math.sin(this.tick * 0.9 + tr.phase) > 0.55 ? 1 : 0)
    } else if (!inAir) {
      down = (Math.sin(this.tick * 1.6 + tr.phase) > 0.5 ? 1 : 0) + Math.max(0, Math.round(-ship.liftZ * LIFT))
    }

    const frame = this.frameOf(p, tr)
    const art = this.art(p.stage, p.status, frame, hi, drawHeel, pose.art === null || pose.model !== model) ?? pose.art!
    pose.art = art
    pose.model = model

    const s = this.sim.get(p.id)
    return {
      ship,
      art,
      lut: liveryLut(liveryFor(p.id, p.stage, p.status)),
      lift: inAir ? Math.max(0, Math.round(ship.liftZ * LIFT)) : 0,
      down,
      inAir,
      moving: !!s && s.speed > 2 && canSail(p.stage, p.status),
      selected: false,
      hover: false,
      phase: tr.phase,
    }
  }

  /** Uses whatever is left of the frame's budget to draw sprites a sailing ship is about to need. */
  private prefetch(draws: Draw[]): void {
    for (let n = 0; n < draws.length && this.budget > 0; n++) {
      const d = draws[(this.prefetchAt + n) % draws.length]
      const p = d.ship.project
      if (!isAnimated(p.stage, p.status) || p.stage === 'idea') continue
      const pose = this.poses.get(p.id)
      if (!pose) continue
      for (const turn of [0, 1, -1]) {
        for (let f = 0; f < FRAMES && this.budget > 0; f++) {
          const hi = wrapHeading(pose.hi + turn)
          if (!this.arts.has(this.artKey(p.stage, p.status, f, hi, pose.heel))) this.art(p.stage, p.status, f, hi, pose.heel, false)
        }
      }
    }
    this.prefetchAt++
  }

  // ---- Drawing --------------------------------------------------------------

  /** Draws one frame onto the canvas and reports where each vessel ended up. `w` and `h` are in sea pixels. */
  render(ctx: CanvasRenderingContext2D, w: number, h: number, input: RenderInput): LiveShip[] {
    if (!this.img || !this.surface || this.img.width !== w || this.img.height !== h) {
      this.img = new ImageData(w, h)
      this.surface = new Surface(w, h, new Uint32Array(this.img.data.buffer))
    }
    const live = this.renderTo(this.surface, input)
    ctx.putImageData(this.img, 0, 0)
    return live
  }

  /** Draws one frame onto a plain pixel grid. */
  renderTo(s: Surface, input: RenderInput): LiveShip[] {
    const { originX, originY, selectedId, hoverId } = input
    const t = this.tick
    // Drawing a new sprite takes a few milliseconds, so only a couple are made per frame once things are running.
    this.budget = this.warm ? 2 : 10000
    this.warm = true

    this.sea.draw(s, originX, originY)
    drawWaveMarks(s, originX, originY, t)

    const islands = ISLANDS.map((def) => ({ def, x: def.wx - originX, y: def.wy - originY }))
    for (const isl of islands) {
      let shore = this.shores.get(isl.def)
      if (!shore) {
        shore = buildShoreMap(isl.def)
        this.shores.set(isl.def, shore)
      }
      drawShoreFoam(s, isl.def, shore, isl.x, isl.y, t)
    }

    this.drawClouds(s, originX, originY, true)

    const live = this.resolveLive(input.ships, originX, originY)
    const draws = live.map((ship) => {
      const d = this.pose(ship, shipTraits(ship.project.id))
      d.selected = ship.project.id === selectedId
      d.hover = ship.project.id === hoverId && !d.selected
      return d
    })

    // Shadows first, so no shadow ever falls across another vessel's sprite.
    for (const isl of islands) drawShadow(s, islandArt(isl.def).shadow, isl.x, isl.y, C.shadow, 0.5)
    for (const d of draws) {
      if (d.ship.project.status === 'dropped' && !d.inAir) continue
      const off = shadowOffset(d.lift)
      drawShadow(s, d.art.shadow, d.ship.sx + Math.round(off.x), d.ship.sy + d.down + Math.round(off.y), C.shadow, d.inAir ? 0.4 : 0.55)
    }

    // Things lying on the water: wakes, ripples, splash rings, selection rings.
    for (const d of draws) this.drawWake(s, d.ship.project.id, originX, originY)
    for (const r of this.rings) {
      if (r.delay > 0) continue
      const k = r.age / r.life
      const radius = r.r0 + (r.r1 - r.r0) * (1 - Math.pow(1 - k, 2.2))
      ring(s, Math.round(r.x) - originX, Math.round(r.y) - originY, radius, k < 0.45 ? C.foam : C.foamSoft, k > 0.55 ? 2 : 0, 2)
    }
    for (const d of draws) this.drawWaterMarks(s, d, t)

    // Islands and vessels, back to front. Whatever is being carried goes on top.
    const order: { y: number; draw?: Draw; isl?: (typeof islands)[number] }[] = [
      ...draws.map((d) => ({ y: d.inAir ? 1e9 : d.ship.pos.y, draw: d })),
      ...islands.map((isl) => ({ y: isl.def.wy, isl })),
    ]
    order.sort((a, b) => a.y - b.y)
    const sway = Math.sin(t * 0.7) > 0.3 ? 1 : 0
    for (const item of order) {
      if (item.isl) {
        const art = islandArt(item.isl.def)
        drawSprite(s, art.frames[sway], item.isl.x, item.isl.y, SCENERY_LUT, { clipBelow: 0 })
        if (art.lamp && t % 4.2 < 0.5) {
          const big = t % 4.2 < 0.3
          twinkle(s, item.isl.x + art.lamp.x, item.isl.y + art.lamp.y, big ? 3 : 2, C.white, C.lampGlow)
        }
      } else if (item.draw) {
        this.drawVessel(s, item.draw, t)
      }
    }

    for (const d of this.drops) {
      const x = Math.round(d.x) - originX
      const y = Math.round(d.y - d.z) - originY
      const c = d.vz > -15 ? C.foam : C.foamSoft
      s.set(x, y, c)
      if (d.big) {
        s.set(x + 1, y, c)
        s.set(x, y + 1, C.foamSoft)
      }
    }
    for (const sp of this.sparkles) {
      if (sp.delay > 0) continue
      const k = sp.age / sp.life
      const size = k < 0.25 ? 1 : k < 0.6 ? 2 : k < 0.85 ? 1 : 0
      twinkle(s, Math.round(sp.x) - originX, Math.round(sp.y - sp.z) - originY, size, C.white, C.gold)
    }

    this.drawClouds(s, originX, originY, false)
    this.prefetch(draws)
    return live
  }

  private drawWake(s: Surface, id: string, originX: number, originY: number): void {
    const list = this.wakes.get(id)
    if (!list) return
    for (const w of list) {
      const x = Math.round(w.x) - originX
      const y = Math.round(w.y) - originY
      const k = w.age / w.life
      if (w.kind === 1) {
        if (k < 0.5 || w.n % 2 === 0) s.set(x, y, k < 0.35 ? C.foam : C.foamSoft)
        continue
      }
      if (k < 0.34) {
        s.set(x, y, C.foam)
        s.set(x + 1, y, C.foam)
      } else if (k < 0.7) {
        if (w.n % 4 !== 0) {
          s.set(x, y, C.foamSoft)
          if (w.n % 4 === 1) s.set(x + 1, y, C.foamSoft)
        }
      } else if (w.n % 3 === 0) {
        s.set(x, y, C.foamSoft)
      }
    }
  }

  /** Ripples and rings on the water around one vessel. */
  private drawWaterMarks(s: Surface, d: Draw, t: number): void {
    const p = d.ship.project
    const { sx, sy } = d.ship
    const r = RING_RADIUS[p.stage]

    if (d.inAir) {
      // Where it will come down.
      ring(s, sx, sy, r * 0.62, C.gold, 2, 2, Math.floor(t * 8))
      return
    }
    if (p.stage === 'idea' && p.status === 'active') {
      // A live idea sends out a ripple every couple of seconds.
      const k = ((t * 0.42 + d.phase) % 1 + 1) % 1
      if (k < 0.8) ring(s, sx, sy, 7.5 + k * 9, k < 0.4 ? C.foamSoft : C.shallow, k < 0.25 ? 0 : 2, k < 0.55 ? 1 : 3)
    }
    if (d.selected) ring(s, sx, sy, r, C.gold, 4, 3, Math.floor(t * 7))
    else if (d.hover) ring(s, sx, sy, r, C.foam, 2, 3, Math.floor(t * 7))
  }

  private drawVessel(s: Surface, d: Draw, t: number): void {
    const p = d.ship.project
    const { sx, sy } = d.ship
    const outline = d.selected || d.ship.carried ? C.gold : d.hover ? C.white : undefined
    if (d.inAir) {
      drawSprite(s, d.art.sprite, sx, sy - d.lift, d.lut, { outline })
    } else {
      drawSprite(s, d.art.sprite, sx, sy + d.down, d.lut, {
        clipBelow: d.down,
        waterline: d.moving ? C.foam : C.foamSoft,
        sunk: p.status === 'dropped' ? C.sunk : undefined,
        outline,
      })
    }

    // An idea's lamp glints now and then: steady gold while it's live, a red blink while it's blocked.
    if (p.stage === 'idea' && (p.status === 'active' || p.status === 'blocked')) {
      const beat = (t * (p.status === 'blocked' ? 0.9 : 0.36) + d.phase) % 1
      if (beat < 0.16) {
        const glow = p.status === 'blocked' ? C.redGlow : C.lampGlow
        twinkle(s, sx, sy + d.down - d.lift - 12, beat < 0.09 ? 2 : 1, C.white, glow)
      }
    }
  }

  private drawClouds(s: Surface, originX: number, originY: number, shadows: boolean): void {
    const CW = 420
    const CH = 290
    const HEIGHT = 46
    const drift = this.tick * 2.4
    const off = shadowOffset(HEIGHT)
    const cx0 = Math.floor((originX - drift - 140) / CW)
    const cx1 = Math.floor((originX + s.w - drift + 140) / CW)
    const cy0 = Math.floor((originY - 120) / CH)
    const cy1 = Math.floor((originY + s.h + 160) / CH)
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        if (hash2(cx * 7 + 3, cy * 13 - 5) > 0.72) continue
        const art = cloudArt(Math.floor(hash2(cx - 11, cy + 29) * CLOUD_SHAPES))
        const gx = Math.round(cx * CW + 50 + hash2(cx, cy) * (CW - 100) + drift) - originX
        const gy = Math.round(cy * CH + 40 + hash2(cx + 19, cy - 7) * (CH - 80)) - originY
        if (shadows) drawShadow(s, art.shadow, gx + Math.round(off.x), gy + Math.round(off.y), C.deep, 0.34)
        else drawSprite(s, art.sprite, gx, gy - HEIGHT, CLOUD_LUT)
      }
    }
  }
}
