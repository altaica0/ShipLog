/// <reference types="node" />
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { STAGES, STATUSES, type Project, type Stage, type Status } from '../../../shared/types'
import { SeaEngine, type ChartShip } from '../seaEngine'
import { pack } from './color'
import { liveryLut, SEA, type Livery } from './palette'
import { FRAMES, vesselModel, WRECK_POSE } from './ships'
import { drawShadow, drawSprite, Surface } from './surface'
import { renderShadow, renderSprite, SLOT_OUTLINE } from './voxel'

/**
 * Set SHIPLOG_SHEET_DIR to a folder and this test also writes contact sheets of every vessel there,
 * which is the quickest way to look at the sprites while changing the models:
 *
 *   SHIPLOG_SHEET_DIR=out/sheets npx vitest run sprites
 */
const SHEET_DIR = process.env.SHIPLOG_SHEET_DIR

function crc32(buf: Uint8Array): number {
  let c = ~0
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  out.set(data, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

/** Writes a surface as a PNG, scaled up with hard pixels. */
export function writePng(file: string, s: Surface, scale = 1): void {
  const w = s.w * scale
  const h = s.h * scale
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1)
    for (let x = 0; x < w; x++) {
      const c = s.px[Math.floor(y / scale) * s.w + Math.floor(x / scale)]
      raw[row + 1 + x * 4] = c & 255
      raw[row + 2 + x * 4] = (c >> 8) & 255
      raw[row + 3 + x * 4] = (c >> 16) & 255
      raw[row + 4 + x * 4] = 255
    }
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head[8] = 8
  head[9] = 6
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(
    file,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', head),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', new Uint8Array(0)),
    ]),
  )
}

const livery = (over: Partial<Livery> = {}): Livery => ({
  accent: 0,
  timber: 0,
  raw: false,
  lamp: 'lit',
  redFlag: false,
  wreck: false,
  ...over,
})

describe('vessel sprites', () => {
  it('draws every stage and status from every side', () => {
    for (const stage of STAGES) {
      for (const status of STATUSES) {
        const model = vesselModel(stage, status, 0)
        for (let k = 0; k < 8; k++) {
          const sp = renderSprite(model, (k / 8) * Math.PI * 2, 0, { outline: true, crease: true })
          let filled = 0
          let outline = 0
          for (const s of sp.slot) {
            if (s) filled++
            if (s === SLOT_OUTLINE) outline++
          }
          expect(filled, `${stage}/${status} heading ${k}`).toBeGreaterThan(40)
          expect(outline).toBeGreaterThan(10)
          expect(sp.ox).toBeGreaterThan(0)
          expect(sp.ox).toBeLessThan(sp.w)
          expect(sp.oy).toBeGreaterThan(0)
          expect(sp.oy).toBeLessThan(sp.h)
        }
      }
    }
  })

  it('keeps the outline one pixel thick: no outline pixel sits inside the shape', () => {
    const sp = renderSprite(vesselModel('shipped', 'active', 0), 0.4, 0, { outline: true })
    for (let y = 1; y < sp.h - 1; y++) {
      for (let x = 1; x < sp.w - 1; x++) {
        const at = y * sp.w + x
        if (sp.slot[at] !== SLOT_OUTLINE) continue
        const neighbours = [sp.slot[at - 1], sp.slot[at + 1], sp.slot[at - sp.w], sp.slot[at + sp.w]]
        expect(neighbours.some((s) => s !== 0 && s !== SLOT_OUTLINE)).toBe(true)
      }
    }
  })

  it('gives a sailing ship a bigger shadow than its hull alone', () => {
    const sailing = renderShadow(vesselModel('shipped', 'active', 0), 0, 0)
    const count = (mask: Uint8Array): number => mask.reduce((n, v) => n + v, 0)
    expect(count(sailing.mask)).toBeGreaterThan(300)
    expect(count(sailing.mask)).toBeGreaterThan(count(renderShadow(vesselModel('shipped', 'dropped', 0), 0, 0).mask))
  })

  it.runIf(SHEET_DIR)('writes contact sheets', () => {
    const sea = pack(SEA.base)
    const shadow = pack(SEA.shadow)
    const cellW = 76
    const cellH = 70
    const headings = 12

    const wreck = (stage: (typeof STAGES)[number]) => ({ stage, status: 'dropped' as const, liv: livery({ wreck: true, lamp: 'off' }), ...WRECK_POSE[stage] })
    const rows: { stage: (typeof STAGES)[number]; status: (typeof STATUSES)[number]; liv: Livery; heel?: number; sink?: number }[] = [
      { stage: 'shipped', status: 'active', liv: livery({ accent: 0 }) },
      { stage: 'shipped', status: 'active', liv: livery({ accent: 3, timber: 1 }), heel: 0.22 },
      { stage: 'shipped', status: 'paused', liv: livery({ accent: 1 }) },
      { stage: 'shipped', status: 'blocked', liv: livery({ accent: 4, redFlag: true }) },
      wreck('shipped'),
      { stage: 'building', status: 'active', liv: livery({ accent: 2, raw: true }) },
      { stage: 'building', status: 'active', liv: livery({ accent: 5, raw: true, timber: 1 }), heel: -0.22 },
      { stage: 'building', status: 'paused', liv: livery({ accent: 6, raw: true }) },
      wreck('building'),
      { stage: 'idea', status: 'active', liv: livery({ accent: 3 }) },
      { stage: 'idea', status: 'paused', liv: livery({ accent: 0, lamp: 'off' }) },
      { stage: 'idea', status: 'blocked', liv: livery({ accent: 4, lamp: 'red', redFlag: true }) },
      wreck('idea'),
    ]

    const sheet = new Surface(cellW * headings, cellH * rows.length)
    sheet.fill(sea)
    rows.forEach((row, r) => {
      for (let k = 0; k < headings; k++) {
        const heading = (k / headings) * Math.PI * 2
        const model = vesselModel(row.stage, row.status, k % FRAMES)
        const x = k * cellW + cellW / 2
        const y = r * cellH + cellH - 16
        const sink = row.sink ?? 0
        if (!sink) drawShadow(sheet, renderShadow(model, heading, row.heel ?? 0), x, y, shadow, 0.55)
        const sp = renderSprite(model, heading, row.heel ?? 0, { outline: true, crease: true })
        drawSprite(sheet, sp, x, y + sink, liveryLut(row.liv), {
          clipBelow: sink,
          sunk: sink ? pack(SEA.sunk) : undefined,
          waterline: pack(SEA.foamSoft),
        })
      }
    })
    writePng(path.join(SHEET_DIR!, 'vessels.png'), sheet, 3)
    writePng(path.join(SHEET_DIR!, 'vessels-1x.png'), sheet, 1)
  })

  it.runIf(SHEET_DIR)('writes a full scene', () => {
    // Laid out like the e2e fixture, so the sheet shows what the app opens on.
    const fleet: [string, Stage, Status, number, number][] = [
      ['weather-station', 'building', 'blocked', -155, -72],
      ['garden-robot', 'building', 'active', -45, -78],
      ['pixel-platformer', 'building', 'active', 68, -68],
      ['chiptune-album', 'idea', 'paused', 158, -32],
      ['trail-guide', 'shipped', 'active', -145, 16],
      ['chess-engine', 'idea', 'paused', 132, 34],
      ['kite-photos', 'idea', 'dropped', -118, 86],
      ['space-colony-mod', 'idea', 'active', 8, 88],
      ['sourdough', 'shipped', 'paused', 118, 92],
    ]
    const ships: ChartShip[] = fleet.map(([id, stage, status, x, y]) => ({
      project: { id, title: id, stage, status, next: '', notes: '', updated: 0 } as unknown as Project,
      pos: { x, y },
    }))
    const engine = new SeaEngine()
    engine.resetAndSeed(ships)
    const t0 = performance.now()
    for (let i = 0; i < 40; i++) engine.step(ships, 0.05)
    const views: [string, number, number, number, number, number][] = [
      ['scene', 480, 300, -240, -143, 3],
      ['scene-wide', 720, 450, -360, -218, 2],
      ['scene-harbour', 480, 300, 60, -260, 3],
      ['scene-cay', 480, 300, -420, 0, 3],
    ]
    for (const [name, w, h, ox, oy, scale] of views) {
      const s = new Surface(w, h)
      engine.renderTo(s, { ships, originX: ox, originY: oy, selectedId: name === 'scene' ? 'sourdough' : null, hoverId: null })
      writePng(path.join(SHEET_DIR!, `${name}.png`), s, scale)
    }
    // How long a steady frame takes once the sprites are cached.
    const s = new Surface(720, 450)
    const t1 = performance.now()
    const frames = 600
    let worst = 0
    for (let i = 0; i < frames; i++) {
      const f0 = performance.now()
      engine.step(ships, 0.016)
      engine.renderTo(s, { ships, originX: -360, originY: -218, selectedId: null, hoverId: null })
      worst = Math.max(worst, performance.now() - f0)
    }
    const mean = (performance.now() - t1) / frames
    writeFileSync(
      path.join(SHEET_DIR!, 'timing.txt'),
      `setup ${(t1 - t0).toFixed(0)}ms, mean frame ${mean.toFixed(2)}ms, worst frame ${worst.toFixed(2)}ms (720x450 sea pixels, ${frames} frames)
`,
    )
  })
})
