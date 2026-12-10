import type { Project, Stage, Status, XY } from '../../shared/types'

/** How much the sea plane is squashed vertically on screen. The renderer in gfx/ uses the same value. */
export const ISO_Y = 0.48

export interface IslandObstacle {
  wx: number
  wy: number
  r: number
  pier?: boolean
  /** More circles to steer clear of, as offsets from the island's centre measured on the flat sea. */
  extra?: readonly { dx: number; dy: number; r: number }[]
}

export interface VesselInput {
  id: string
  stage: Stage
  status: Status
  anchor: XY
  initialHeading: number
  seed: number
}

export interface SplashEvent {
  id: string
  x: number
  y: number
  stage: Stage
  /** 0.6..1.2 impact intensity scaled by drop height. */
  intensity: number
}

export interface VesselState {
  id: string
  /** Current visual world coordinate on the isometric sea chart. */
  x: number
  y: number
  /** Current heading in degrees [0, 360). */
  heading: number
  /** Current forward speed in flat-sea units/sec. */
  speed: number
  /** Current smooth yaw rate in rad/sec (+ = starboard/CW, - = port/CCW). */
  angVel: number
  /** Current 3D roll / list angle in radians around the keel axis. */
  heel: number
  /** Altitude above the water plane in voxels (> 0 lifted in air, < 0 submerged splash plunge). */
  liftZ: number
  /** Vertical velocity in voxels/sec. */
  liftVz: number
  /** True while actively carried by the pointer. */
  carried: boolean
  /** True after release while accelerating downward under gravity toward splashdown. */
  falling: boolean
  /** Parametric figure-eight course progress [0, 2π). */
  coursePhase: number
  /** Orientation of this ship's figure-eight course in radians. */
  courseAngle: number
  /** Semi-major / semi-minor axes of the figure-eight loop in flat-sea space. */
  courseA: number
  courseB: number
  /** Direction along the figure-eight (+1 or -1). */
  courseDir: 1 | -1
  /** Center offset of the course in flat-sea space (nudged clear of nearby islands). */
  courseCx: number
  courseCy: number
  /** Saved anchor snapshot so external layout edits re-center the course. */
  anchorX: number
  anchorY: number
  /** Previous frame x while carried, for subtle dangling sway. */
  prevCarryX: number
  /** Wave-swell roll phase. */
  swellPhase: number
}

interface FlatCircle {
  fx: number
  fy: number
  r: number
}

function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360
}

function angleDiffRad(target: number, current: number): number {
  return Math.atan2(Math.sin(target - current), Math.cos(target - current))
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

export function canSail(stage: Stage, status: Status): boolean {
  return stage !== 'idea' && status === 'active'
}

function vesselRadius(stage: Stage): number {
  return stage === 'shipped' ? 20 : stage === 'building' ? 15 : 10
}

function cruiseSpeed(stage: Stage): number {
  return stage === 'shipped' ? 14.0 : 16.5
}

/** Max steady turning rate (rad/s) at full headway — guarantees wide, majestic turning radii. */
function maxTurnRate(stage: Stage): number {
  return stage === 'shipped' ? 0.38 : 0.48
}

function carryHeight(stage: Stage): number {
  return stage === 'idea' ? 9.5 : 11.5
}

/** Converts island definitions (plus optional pier) into flat-sea obstacle circles. */
export function buildIslandCircles(islands: readonly IslandObstacle[]): FlatCircle[] {
  const out: FlatCircle[] = []
  for (const isl of islands) {
    out.push({ fx: isl.wx, fy: isl.wy / ISO_Y, r: isl.r + 18 })
    if (isl.pier) {
      out.push({ fx: isl.wx - 26, fy: (isl.wy + 8) / ISO_Y, r: 16 })
    }
    for (const e of isl.extra ?? []) {
      out.push({ fx: isl.wx + e.dx, fy: isl.wy / ISO_Y + e.dy, r: e.r })
    }
  }
  return out
}

/** Evaluates a figure-eight (Gerono lemniscate) point and tangent in flat-sea coordinates. */
function evalFigureEight(
  cx: number,
  cy: number,
  a: number,
  b: number,
  angle: number,
  phase: number,
): { fx: number; fy: number; tx: number; ty: number; arcSpeed: number } {
  const s = Math.sin(phase)
  const c = Math.cos(phase)
  const lx = a * s
  const ly = b * s * c
  const dlx = a * c
  const dly = b * (c * c - s * s)
  const ca = Math.cos(angle)
  const sa = Math.sin(angle)
  const fx = cx + lx * ca - ly * sa
  const fy = cy + lx * sa + ly * ca
  const tx = dlx * ca - dly * sa
  const ty = dlx * sa + dly * ca
  return { fx, fy, tx, ty, arcSpeed: Math.hypot(tx, ty) || 1 }
}

/**
 * Autonomous nautical sailing & pickup/splashdown simulator for ShipLog vessels.
 *
 * - Runs in flat-sea coordinates `(fx = wx, fy = wy / ISO_Y)` so turning arcs project as
 *   true 2:1 isometric ellipses and bows always align with screen travel.
 * - Active ships sail wide, sweeping figure-eight voyages via pure-pursuit carrot tracking
 *   with smooth rudder inertia and speed-coupled turn authority (never stopping to pivot).
 * - Picking up a vessel lifts it off the water with gentle dangling sway; releasing drops it
 *   under gravity into a buoyant plunge and emits a splashdown event.
 */
export class SeaSimulator {
  private states = new Map<string, VesselState>()
  private islandCircles: FlatCircle[]
  private clock = 0

  constructor(islands: readonly IslandObstacle[]) {
    this.islandCircles = buildIslandCircles(islands)
  }

  reset(): void {
    this.states.clear()
    this.clock = 0
  }

  get(id: string): VesselState | undefined {
    return this.states.get(id)
  }

  /** Moves a carried vessel smoothly with the cursor while preserving its lifted altitude. */
  moveCarried(id: string, anchor: XY): void {
    const s = this.states.get(id)
    if (!s) return
    s.x = anchor.x
    s.y = anchor.y
    s.anchorX = anchor.x
    s.anchorY = anchor.y
    s.speed = 0
    s.angVel = 0
    s.carried = true
    s.falling = false
  }

  /** Drops a newly created vessel in from above the water so it plops in with a splash. */
  dropIn(id: string, anchor: XY, stage: Stage = 'idea'): void {
    const s = this.states.get(id)
    if (!s) return
    s.x = anchor.x
    s.y = anchor.y
    s.anchorX = anchor.x
    s.anchorY = anchor.y
    s.liftZ = carryHeight(stage) * 0.9
    s.liftVz = -8
    s.carried = false
    s.falling = true
  }

  /** Immediately repositions a vessel on the water and re-centers its figure-eight course. */
  snapToAnchor(id: string, anchor: XY): void {
    const s = this.states.get(id)
    if (!s) return
    s.x = anchor.x
    s.y = anchor.y
    s.anchorX = anchor.x
    s.anchorY = anchor.y
    s.speed = 0
    s.angVel = 0
    s.heel = 0
    s.liftZ = 0
    s.liftVz = 0
    s.carried = false
    s.falling = false
    this.planCourse(s, anchor, s.courseA > 96 ? 'shipped' : 'building')
  }

  sync(vessels: readonly VesselInput[]): void {
    const alive = new Set<string>()
    for (const v of vessels) {
      alive.add(v.id)
      const existing = this.states.get(v.id)
      if (!existing) {
        const s: VesselState = {
          id: v.id,
          x: v.anchor.x,
          y: v.anchor.y,
          heading: normalizeDeg(v.initialHeading),
          speed: canSail(v.stage, v.status) ? cruiseSpeed(v.stage) * 0.85 : 0,
          angVel: 0,
          heel: 0,
          liftZ: 0,
          liftVz: 0,
          carried: false,
          falling: false,
          coursePhase: 0,
          courseAngle: 0,
          courseA: v.stage === 'shipped' ? 112 : 92,
          courseB: v.stage === 'shipped' ? 118 : 98,
          courseDir: (v.seed & 1) === 0 ? 1 : -1,
          courseCx: v.anchor.x,
          courseCy: v.anchor.y / ISO_Y,
          anchorX: v.anchor.x,
          anchorY: v.anchor.y,
          prevCarryX: v.anchor.x,
          swellPhase: ((v.seed >>> 4) % 628) / 100,
        }
        this.planCourse(s, v.anchor, v.stage, v.seed)
        if (canSail(v.stage, v.status)) {
          const pt = evalFigureEight(s.courseCx, s.courseCy, s.courseA, s.courseB, s.courseAngle, s.coursePhase)
          const tanRad = Math.atan2(pt.ty * s.courseDir, pt.tx * s.courseDir)
          s.heading = normalizeDeg((tanRad * 180) / Math.PI)
        }
        this.states.set(v.id, s)
      } else {
        const wantA = v.stage === 'shipped' ? 112 : 92
        const wantB = v.stage === 'shipped' ? 118 : 98
        if (existing.courseA !== wantA) {
          existing.courseA = wantA
          existing.courseB = wantB
        }
        if (existing.anchorX !== v.anchor.x || existing.anchorY !== v.anchor.y) {
          existing.anchorX = v.anchor.x
          existing.anchorY = v.anchor.y
          this.planCourse(existing, v.anchor, v.stage, v.seed)
        }
        if (v.stage === 'idea' && !existing.carried && !existing.falling) {
          existing.x = v.anchor.x
          existing.y = v.anchor.y
          existing.speed = 0
          existing.angVel = 0
        }
      }
    }
    for (const id of this.states.keys()) {
      if (!alive.has(id)) this.states.delete(id)
    }
  }

  /** Picks a clear figure-eight orientation centered at the ship's home anchor so it avoids islands. */
  private planCourse(s: VesselState, anchor: XY, stage: Stage, seed = 0): void {
    const cx = anchor.x
    const cy = anchor.y / ISO_Y
    const a = stage === 'shipped' ? 112 : 92
    const b = stage === 'shipped' ? 118 : 98
    const baseAngle = (((seed >>> 8) % 360) * Math.PI) / 180

    let bestAngle = baseAngle
    let bestClearance = -Infinity
    for (let k = 0; k < 8; k++) {
      const ang = baseAngle + (k * Math.PI) / 8
      let minClear = 999
      for (let i = 0; i < 12; i++) {
        const pt = evalFigureEight(cx, cy, a, b, ang, (i / 12) * Math.PI * 2)
        for (const isl of this.islandCircles) {
          const d = Math.hypot(pt.fx - isl.fx, pt.fy - isl.fy) - (isl.r + 18)
          if (d < minClear) minClear = d
        }
      }
      if (minClear > bestClearance) {
        bestClearance = minClear
        bestAngle = ang
      }
    }

    s.courseCx = cx
    s.courseCy = cy
    s.courseA = a
    s.courseB = b
    s.courseAngle = bestAngle
    s.coursePhase = 0
  }

  /** Advances physics and returns any splashdown events triggered on this tick. */
  step(
    vessels: readonly VesselInput[],
    dt: number,
    options: { hoverId?: string | null; draggingId?: string | null } = {},
  ): SplashEvent[] {
    if (dt <= 0) return []
    this.clock += dt
    this.sync(vessels)

    const hoverId = options.hoverId ?? null
    const draggingId = options.draggingId ?? null
    const splashes: SplashEvent[] = []

    const snap = vessels.map((v) => {
      const s = this.states.get(v.id)!
      const rad = (s.heading * Math.PI) / 180
      return {
        v,
        s,
        fx: s.x,
        fy: s.y / ISO_Y,
        vx: Math.cos(rad) * s.speed,
        vy: Math.sin(rad) * s.speed,
        r: vesselRadius(v.stage),
      }
    })

    for (const me of snap) {
      const { v, s } = me

      // --- 1. Picked up & carried in the air ---
      if (v.id === draggingId) {
        const prevX = s.carried ? s.prevCarryX : v.anchor.x
        s.carried = true
        s.falling = false
        s.x = v.anchor.x
        s.y = v.anchor.y
        s.anchorX = v.anchor.x
        s.anchorY = v.anchor.y
        s.speed = 0
        s.angVel = 0

        // Spring smoothly upward off the water into the air
        const targetZ = carryHeight(v.stage)
        const liftAcc = (targetZ - s.liftZ) * 95 - s.liftVz * 14
        s.liftVz += liftAcc * dt
        s.liftZ = Math.max(0, s.liftZ + s.liftVz * dt)

        // Subtle pendulum sway proportional to horizontal carry motion
        const carryVx = (s.x - prevX) / dt
        s.prevCarryX = s.x
        const swayTarget = clamp(-carryVx * 0.0022, -0.24, 0.24)
        s.heel += (swayTarget - s.heel) * Math.min(1, 10 * dt)
        continue
      }

      // Just released from a drag → re-center course and drop under gravity!
      if (s.carried) {
        s.carried = false
        this.planCourse(s, v.anchor, v.stage, v.seed)
        if (s.liftZ > 1.2) {
          s.falling = true
          s.liftVz = Math.min(s.liftVz, -12)
        }
      }

      // --- 2. Falling under gravity toward water splashdown ---
      if (s.falling) {
        s.liftVz -= 260 * dt
        s.liftZ += s.liftVz * dt
        // Gentle leveling as it drops
        s.heel += (0 - s.heel) * Math.min(1, 4 * dt)
        if (s.liftZ <= 0) {
          s.falling = false
          const impactSpeed = Math.abs(s.liftVz)
          const intensity = clamp(impactSpeed / 70, 0.65, 1.25)
          s.liftZ = -0.1
          // Buoyant plunge downward into the water so the hull briefly dips beneath the waterline
          s.liftVz = -(v.stage === 'idea' ? 28 : v.stage === 'building' ? 38 : 44) * Math.min(1.15, intensity)
          // Playful small splash roll impulse
          s.heel = (s.courseDir * 0.16) * intensity
          splashes.push({ id: v.id, x: s.x, y: s.y, stage: v.stage, intensity })
        }
        continue
      }

      // --- 3. Buoyant damped spring after splashdown ---
      if (Math.abs(s.liftZ) > 0.02 || Math.abs(s.liftVz) > 0.08) {
        const acc = -72 * s.liftZ - 7.6 * s.liftVz
        s.liftVz += acc * dt
        s.liftZ += s.liftVz * dt
      } else {
        s.liftZ = 0
        s.liftVz = 0
      }

      // --- 4. Stationary vessels (buoys, paused, blocked, dropped) ---
      if (!canSail(v.stage, v.status)) {
        if (v.stage === 'idea') {
          s.x = v.anchor.x
          s.y = v.anchor.y
          s.speed = 0
          s.angVel = 0
          s.heel += (0 - s.heel) * Math.min(1, 5 * dt)
        } else {
          s.speed = Math.max(0, s.speed - 14 * dt)
          s.angVel *= Math.max(0, 1 - 4 * dt)
          if (s.speed > 0.05) {
            const rad = (s.heading * Math.PI) / 180 + s.angVel * dt
            s.heading = normalizeDeg((rad * 180) / Math.PI)
            s.x += Math.cos(rad) * s.speed * dt
            s.y += Math.sin(rad) * s.speed * ISO_Y * dt
          }
          const idleSwell = v.status === 'dropped' ? 0 : Math.sin(this.clock * 1.3 + s.swellPhase) * 0.035
          s.heel += (idleSwell - s.heel) * Math.min(1, 3.0 * dt)
        }
        continue
      }

      // --- 5. Active sailing along wide figure-eight with obstacle avoidance ---
      const fx = me.fx
      const fy = me.fy
      const curRad = (s.heading * Math.PI) / 180
      const fwdX = Math.cos(curRad)
      const fwdY = Math.sin(curRad)
      const rightX = -fwdY
      const rightY = fwdX
      const baseSpd = cruiseSpeed(v.stage)
      const maxTurn = maxTurnRate(v.stage)

      const curPt = evalFigureEight(s.courseCx, s.courseCy, s.courseA, s.courseB, s.courseAngle, s.coursePhase)
      const distToCarrot = Math.hypot(curPt.fx - fx, curPt.fy - fy)
      if (distToCarrot < 52) {
        const catchup = distToCarrot < 24 ? 1.55 : 1.05
        const dPhase = ((Math.max(s.speed, baseSpd * 0.5) * catchup) / curPt.arcSpeed) * dt * s.courseDir
        s.coursePhase = (s.coursePhase + dPhase + Math.PI * 2) % (Math.PI * 2)
      }

      const lookPhase = (s.coursePhase + (36 / curPt.arcSpeed) * s.courseDir + Math.PI * 2) % (Math.PI * 2)
      const targetPt = evalFigureEight(s.courseCx, s.courseCy, s.courseA, s.courseB, s.courseAngle, lookPhase)

      let courseDx = targetPt.fx - fx
      let courseDy = targetPt.fy - fy
      const cLen = Math.hypot(courseDx, courseDy) || 1
      courseDx /= cLen
      courseDy /= cLen

      let avoidBias = 0

      // Islands & harbor pier avoidance
      for (const isl of this.islandCircles) {
        const clearR = isl.r + me.r + 12
        const toIx = isl.fx - fx
        const toIy = isl.fy - fy
        const dist = Math.hypot(toIx, toIy) || 0.001
        const aheadDot = (toIx * fwdX + toIy * fwdY) / dist
        if (dist < clearR + 68 && aheadDot > -0.2) {
          const sideDot = toIx * rightX + toIy * rightY
          const perpDist = Math.abs(sideDot)
          if (perpDist < clearR + 14) {
            const prox = clamp(1 - (dist - clearR * 0.8) / 72, 0, 1)
            const awaySide = sideDot >= 0 ? -1 : 1
            avoidBias += awaySide * prox * prox * 1.45
          }
        }
        if (dist < clearR) {
          const awayRad = Math.atan2(-toIy, -toIx)
          avoidBias += angleDiffRad(awayRad, curRad) * 0.9
        }
      }

      // Other vessels & buoys avoidance (ignore vessels currently lifted high in the air)
      for (const other of snap) {
        if (other.v.id === v.id || other.s.carried || other.s.falling) continue
        const minClear = me.r + other.r + 30
        const relX = other.fx - fx
        const relY = other.fy - fy
        const dist = Math.hypot(relX, relY) || 0.001

        const rvx = other.vx - me.vx
        const rvy = other.vy - me.vy
        const rvSq = rvx * rvx + rvy * rvy
        const tCpa = rvSq > 0.01 ? clamp(-(relX * rvx + relY * rvy) / rvSq, 0, 4.5) : 0
        const cpaX = relX + rvx * tCpa
        const cpaY = relY + rvy * tCpa
        const cpaDist = Math.hypot(cpaX, cpaY)

        if (cpaDist < minClear && dist < minClear + 95) {
          const ahead = (relX * fwdX + relY * fwdY) / dist
          if (ahead > -0.35 || dist < minClear) {
            const urgency = clamp(1 - cpaDist / minClear, 0, 1) * clamp(1 - tCpa / 5.2, 0.3, 1)
            const sideDot = cpaX * rightX + cpaY * rightY
            const steerSide = Math.abs(sideDot) < 6 ? 1 : sideDot > 0 ? -1 : 1
            avoidBias += steerSide * urgency * 2.2
          }
        }
        if (dist < minClear * 0.8) {
          const awayRad = Math.atan2(-relY, -relX)
          avoidBias += angleDiffRad(awayRad, curRad) * 1.1
        }
      }

      const courseRad = Math.atan2(courseDy, courseDx)
      const courseErr = angleDiffRad(courseRad, curRad)
      const totalTurnNeed = clamp(courseErr + avoidBias, -Math.PI, Math.PI)

      const isHovered = v.id === hoverId
      const turnEase = 1 - Math.min(0.14, (Math.abs(s.angVel) / maxTurn) * 0.14)
      const targetSpd = isHovered ? baseSpd * 0.12 : baseSpd * turnEase
      const spdRate = isHovered ? 16 : 9
      if (s.speed < targetSpd) s.speed = Math.min(targetSpd, s.speed + spdRate * dt)
      else s.speed = Math.max(targetSpd, s.speed - spdRate * dt)

      const headwayFactor = clamp(s.speed / baseSpd, 0, 1)
      const allowedTurn = maxTurn * headwayFactor
      const targetAngVel = clamp(totalTurnNeed * 0.72, -allowedTurn, allowedTurn)
      s.angVel += (targetAngVel - s.angVel) * Math.min(1, 2.2 * dt)

      const nextRad = curRad + s.angVel * dt
      s.heading = normalizeDeg((nextRad * 180) / Math.PI)

      const turnRatio = clamp(s.angVel / maxTurn, -1, 1)
      const swell = Math.sin(this.clock * 1.45 + s.swellPhase) * 0.055
      const windHeel = 0.05 * headwayFactor
      const targetHeel = clamp(turnRatio * 0.34 + windHeel + swell, -0.42, 0.42)
      s.heel += (targetHeel - s.heel) * Math.min(1, 3.0 * dt)

      let nextFx = fx + Math.cos(nextRad) * s.speed * dt
      let nextFy = fy + Math.sin(nextRad) * s.speed * dt

      for (const isl of this.islandCircles) {
        const hardR = isl.r - 4 + me.r * 0.55
        const idx = nextFx - isl.fx
        const idy = nextFy - isl.fy
        const idist = Math.hypot(idx, idy) || 0.001
        if (idist < hardR) {
          nextFx = isl.fx + (idx / idist) * hardR
          nextFy = isl.fy + (idy / idist) * hardR
        }
      }

      // Steering keeps ships apart; this is the backstop, so one never sails through another.
      for (const other of snap) {
        if (other.v.id === v.id || other.s.carried || other.s.falling) continue
        const hardR = (me.r + other.r) * 1.1
        const odx = nextFx - other.fx
        const ody = nextFy - other.fy
        const odist = Math.hypot(odx, ody) || 0.001
        if (odist < hardR) {
          nextFx = other.fx + (odx / odist) * hardR
          nextFy = other.fy + (ody / odist) * hardR
        }
      }

      s.x = nextFx
      s.y = nextFy * ISO_Y
    }

    return splashes
  }
}

export function projectToVesselInput(project: Project, anchor: XY, initialHeading: number, seed: number): VesselInput {
  return {
    id: project.id,
    stage: project.stage,
    status: project.status,
    anchor,
    initialHeading,
    seed,
  }
}
