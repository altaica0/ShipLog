import { describe, expect, it } from 'vitest'
import { SeaSimulator, ISO_Y, type IslandObstacle, type VesselInput } from './seaSim'

const vessel = (overrides: Partial<VesselInput> & { id: string }): VesselInput => ({
  stage: 'shipped',
  status: 'active',
  anchor: { x: 0, y: 0 },
  initialHeading: 0,
  seed: 42,
  ...overrides,
})

describe('SeaSimulator', () => {
  it('sails active ships across wide figure-eight voyages with continuous headway and listing into turns', () => {
    const sim = new SeaSimulator([])
    const ship = vessel({ id: 'trail-guide', stage: 'shipped', status: 'active', anchor: { x: 20, y: -10 } })
    let maxDist = 0
    let minSpeed = Infinity
    let minHeel = Infinity
    let maxHeel = -Infinity
    let maxAngStep = 0
    let prevHeading: number | null = null

    for (let i = 0; i < 1200; i++) {
      sim.step([ship], 0.05) // 60 seconds simulated (full wide figure-eight!)
      const s = sim.get(ship.id)!
      const d = Math.hypot(s.x - ship.anchor.x, (s.y - ship.anchor.y) / ISO_Y)
      if (d > maxDist) maxDist = d
      if (i > 20 && s.speed < minSpeed) minSpeed = s.speed
      if (s.heel < minHeel) minHeel = s.heel
      if (s.heel > maxHeel) maxHeel = s.heel
      if (prevHeading !== null) {
        const diff = Math.abs((((s.heading - prevHeading + 540) % 360) - 180))
        if (diff > maxAngStep) maxAngStep = diff
      }
      prevHeading = s.heading
    }

    // Covers large sweeping voyage (> 80 flat-sea units from home anchor)
    expect(maxDist).toBeGreaterThan(80)
    // Never stops or stalls in order to turn
    expect(minSpeed).toBeGreaterThan(10)
    // Smooth wide turning radius (never spins on a dime: < 2.2° per 50ms tick)
    expect(maxAngStep).toBeLessThan(2.2)
    // Visibly lists to both port and starboard across the two lobes of the figure-eight
    expect(minHeel).toBeLessThan(-0.12)
    expect(maxHeel).toBeGreaterThan(0.18)
  })

  it('keeps idea buoys and paused, blocked, or dropped vessels stationary and upright', () => {
    const sim = new SeaSimulator([])
    const list: VesselInput[] = [
      vessel({ id: 'buoy', stage: 'idea', status: 'active', anchor: { x: 10, y: 20 } }),
      vessel({ id: 'paused', stage: 'shipped', status: 'paused', anchor: { x: 80, y: 20 } }),
      vessel({ id: 'blocked', stage: 'building', status: 'blocked', anchor: { x: -80, y: 20 } }),
      vessel({ id: 'dropped', stage: 'shipped', status: 'dropped', anchor: { x: 0, y: 90 } }),
    ]

    for (let i = 0; i < 100; i++) sim.step(list, 0.05)

    for (const v of list) {
      const s = sim.get(v.id)!
      expect(s.x).toBe(v.anchor.x)
      expect(s.y).toBe(v.anchor.y)
      expect(s.speed).toBe(0)
      expect(Math.abs(s.heel)).toBeLessThan(0.05)
    }
  })

  it('brakes gently when hovered without spinning in place', () => {
    const sim = new SeaSimulator([])
    const ship = vessel({ id: 'sloop', stage: 'building', status: 'active' })

    for (let i = 0; i < 40; i++) sim.step([ship], 0.05)
    expect(sim.get(ship.id)!.speed).toBeGreaterThan(10)

    for (let i = 0; i < 40; i++) sim.step([ship], 0.05, { hoverId: ship.id })
    const hovered = sim.get(ship.id)!
    expect(hovered.speed).toBeLessThan(3)
    // Turning authority scales down with headway so hovered ships never spin in place
    expect(Math.abs(hovered.angVel)).toBeLessThan(0.12)
  })

  it('steers active ships cleanly around islands without entering dry land', () => {
    const islands: IslandObstacle[] = [{ wx: 0, wy: 0, r: 26, pier: true }]
    const sim = new SeaSimulator(islands)
    const ship = vessel({
      id: 'explorer',
      stage: 'shipped',
      status: 'active',
      anchor: { x: -75, y: 0 },
      initialHeading: 0,
    })

    let minDist = Infinity
    for (let i = 0; i < 800; i++) {
      sim.step([ship], 0.05)
      const s = sim.get(ship.id)!
      const d = Math.hypot(s.x - islands[0].wx, (s.y - islands[0].wy) / ISO_Y)
      if (d < minDist) minDist = d
    }

    expect(minDist).toBeGreaterThan(28)
  })

  it('keeps ships and buoys separated without colliding across large voyages', () => {
    const sim = new SeaSimulator([])
    const list: VesselInput[] = [
      vessel({ id: 'ship-a', stage: 'shipped', status: 'active', anchor: { x: -60, y: 0 }, initialHeading: 0, seed: 11 }),
      vessel({ id: 'ship-b', stage: 'building', status: 'active', anchor: { x: 60, y: 0 }, initialHeading: 180, seed: 29 }),
      vessel({ id: 'buoy', stage: 'idea', status: 'active', anchor: { x: 0, y: 0 }, seed: 7 }),
    ]

    let minShipDist = Infinity
    let minBuoyDist = Infinity
    for (let i = 0; i < 800; i++) {
      sim.step(list, 0.05)
      const a = sim.get('ship-a')!
      const b = sim.get('ship-b')!
      const buoy = sim.get('buoy')!
      const dab = Math.hypot(a.x - b.x, (a.y - b.y) / ISO_Y)
      const dabuoy = Math.hypot(a.x - buoy.x, (a.y - buoy.y) / ISO_Y)
      const dbbuoy = Math.hypot(b.x - buoy.x, (b.y - buoy.y) / ISO_Y)
      if (dab < minShipDist) minShipDist = dab
      if (Math.min(dabuoy, dbbuoy) < minBuoyDist) minBuoyDist = Math.min(dabuoy, dbbuoy)
    }

    expect(minShipDist).toBeGreaterThan(20)
    expect(minBuoyDist).toBeGreaterThan(16)
  })

  it('snaps cleanly to a new dragged anchor and re-centers its course', () => {
    const sim = new SeaSimulator([])
    const ship = vessel({ id: 'brig', anchor: { x: 0, y: 0 } })
    for (let i = 0; i < 40; i++) sim.step([ship], 0.05)

    sim.snapToAnchor('brig', { x: 120, y: -40 })
    const s = sim.get('brig')!
    expect(s.x).toBe(120)
    expect(s.y).toBe(-40)
    expect(s.speed).toBe(0)
    expect(s.heel).toBe(0)
    expect(s.courseCx).toBe(120)
  })

  it('lifts a carried vessel off the water, drops it on release, splashes, plunges buoyantly, and settles', () => {
    const sim = new SeaSimulator([])
    const ship = vessel({ id: 'brig', stage: 'shipped', status: 'active', anchor: { x: 0, y: 0 } })

    // Pick up & drag across the sea
    for (let i = 0; i < 16; i++) {
      ship.anchor = { x: i * 4, y: 0 }
      sim.step([ship], 0.03, { draggingId: 'brig' })
    }
    const carried = sim.get('brig')!
    expect(carried.carried).toBe(true)
    expect(carried.liftZ).toBeGreaterThan(8)
    // Carrying horizontally produces subtle dangling sway
    expect(Math.abs(carried.heel)).toBeGreaterThan(0.05)

    // Release -> accelerates downward under gravity, emits a splashdown event, plunges below waterline, then settles
    const splashes = []
    let minLiftZ = Infinity
    for (let i = 0; i < 60; i++) {
      splashes.push(...sim.step([ship], 0.03))
      const z = sim.get('brig')!.liftZ
      if (z < minLiftZ) minLiftZ = z
    }

    expect(splashes.length).toBe(1)
    expect(splashes[0].id).toBe('brig')
    expect(splashes[0].stage).toBe('shipped')
    expect(minLiftZ).toBeLessThan(-1.2)
    expect(Math.abs(sim.get('brig')!.liftZ)).toBeLessThan(0.25)
  })
})
