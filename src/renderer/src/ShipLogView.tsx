import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import { STATUSES } from '../../shared/types'
import type { Project, Stage, Status, XY } from '../../shared/types'
import DetailsPanel from './DetailsPanel'
import { useDevicePixelRatio } from './dpr'
import { SeaEngine, type ChartShip } from './seaEngine'
import { canSail } from './seaSim'
import { isStale, SHIPPED_COLOR, STAGE_LABEL, STATUS_META } from './meta'
import { Minimap, type MinimapBounds } from './minimap'
import NameBox, { useNameBox } from './NameBox'
import PixelIcon from './PixelIcon'
import type { ShipLog } from './useShipLog'
import { cameraFor, cssToWorld, DEFAULT_ZOOM, seaScale, uiPixel, viewOf, worldToCss, ZOOMS, type Camera } from './view'

/** Size of the corner chart, in its own pixels. On screen each one is a panel pixel. */
const MINIMAP_W = 84
const MINIMAP_H = 56
/** Width the details panel takes from the right edge of the window, in panel pixels. */
const PANEL_CLEAR = 212

/** The part of each vessel that can be clicked and dragged, in sea pixels around its waterline centre. */
const HIT: Record<Stage, { w: number; up: number; down: number }> = {
  idea: { w: 20, up: 25, down: 6 },
  building: { w: 38, up: 30, down: 9 },
  shipped: { w: 50, up: 36, down: 12 },
}

/** "C:\Users\me\Documents\ShipLog" → "Documents\ShipLog" */
function shortPath(dir: string): string {
  return dir.split(/[\\/]/).filter(Boolean).slice(-2).join('\\')
}

/** Spots for vessels that have no saved position yet (e.g. files created in Notepad). */
function placeNew(ids: string[], taken: XY[]): Record<string, XY> {
  const out: Record<string, XY> = {}
  if (taken.length === 0) {
    const cols = Math.min(4, Math.max(1, ids.length))
    const rows = Math.ceil(ids.length / cols)
    ids.forEach((id, i) => {
      const c = i % cols
      const r = Math.floor(i / cols)
      out[id] = {
        x: Math.round((c - (cols - 1) / 2) * 110 + (r % 2 === 1 ? 24 : 0)),
        y: Math.round((r - (rows - 1) / 2) * 74),
      }
    })
    return out
  }
  const minX = Math.min(...taken.map((p) => p.x))
  const maxY = Math.max(...taken.map((p) => p.y))
  ids.forEach((id, i) => {
    out[id] = { x: Math.round(minX + (i % 4) * 110), y: Math.round(maxY + 78 + Math.floor(i / 4) * 74) }
  })
  return out
}

const INK = '#261e2a'
const BRAND_ICON = [
  '....kgg....',
  '....kk.....',
  '...kwk.....',
  '...kwwk....',
  '..kwwwwk...',
  '..kwwwwwk..',
  '.kkkkkkkkk.',
  'kkkkkkkkkkk',
  '.kbbbbbbbk.',
  '..kkkkkkk..',
]
const FOLDER_ICON = ['.kkk......', 'kfffkkkkk.', 'kfffffffk.', 'kfffffffk.', 'kfffffffk.', 'kkkkkkkkk.']
const STALE_ICON = ['kkkkk', '.kkk.', '..k..', '..k..', '.k.k.', 'kkkkk']

/** A nameplate's box, in CSS pixels from the corner of its vessel's marker. */
interface PlateBox {
  left: number
  top: number
  w: number
  h: number
}

interface PlateRect {
  id: string
  /** Who keeps their place when two plates want the same spot: lower stays, higher moves. */
  rank: number
  x0: number
  y0: number
  x1: number
  y1: number
}

/**
 * Works out how far each nameplate has to hang below its usual place so that none covers another.
 * A plate that has moved only goes back once there is room to spare, so it doesn't hop back and forth.
 */
function declutter(rects: PlateRect[], last: ReadonlyMap<string, number>, u: number, dpr: number): Map<string, number> {
  const gap = 3 * u
  const out = new Map<string, number>()
  const placed: PlateRect[] = []
  rects.sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1))
  for (const r of rects) {
    const moved = (last.get(r.id) ?? 0) !== 0
    let dy = 0
    for (let tries = 0; tries < 5; tries++) {
      const pad = dy === 0 && moved ? gap + 4 * u : gap
      let blocker: PlateRect | undefined
      for (const o of placed) {
        if (r.x0 - pad < o.x1 && r.x1 + pad > o.x0 && r.y0 + dy - pad < o.y1 && r.y1 + dy + pad > o.y0) {
          if (!blocker || o.y1 > blocker.y1) blocker = o
        }
      }
      if (!blocker) break
      // On a whole screen pixel, so the lettering stays sharp.
      dy = Math.round((blocker.y1 + gap - r.y0) * dpr) / dpr
    }
    out.set(r.id, dy)
    placed.push({ ...r, y0: r.y0 + dy, y1: r.y1 + dy })
  }
  return out
}

type DragState =
  | { kind: 'ship'; id: string; startX: number; startY: number; origPos: XY; moved: boolean }
  | { kind: 'pan'; startX: number; startY: number; origCam: XY; moved: boolean }

interface Props {
  shipLog: ShipLog
}

export default function ShipLogView({ shipLog }: Props) {
  const { projects, layout, layoutVersion, updateProject, saveLayoutSoon, dataDir } = shipLog
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const minimapRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<SeaEngine | null>(null)
  if (!engineRef.current) engineRef.current = new SeaEngine()
  const minimapPainter = useRef<Minimap | null>(null)
  if (!minimapPainter.current) minimapPainter.current = new Minimap()

  const dpr = useDevicePixelRatio()
  const [size, setSize] = useState({ w: 1200, h: 800 })
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, zoom: DEFAULT_ZOOM })
  const [openId, setOpenId] = useState<string | null>(null)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [panning, setPanning] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [shown, setShown] = useState(false)
  const [posTick, setPosTick] = useState(0)
  const nameBox = useNameBox<{ left: number; top: number; at: XY }>()

  const camRef = useRef(cam)
  camRef.current = cam
  const sizeRef = useRef(size)
  sizeRef.current = size
  const dprRef = useRef(dpr)
  dprRef.current = dpr
  const openIdRef = useRef(openId)
  openIdRef.current = openId
  const hoverIdRef = useRef(hoverId)
  hoverIdRef.current = hoverId
  const draggingIdRef = useRef(draggingId)
  draggingIdRef.current = draggingId
  const markerEls = useRef(new Map<string, HTMLButtonElement>())
  const plateBoxes = useRef(new Map<string, PlateBox>())
  const plateDrops = useRef<Map<string, number>>(new Map())
  const minimapBoundsRef = useRef<MinimapBounds>({ minX: -200, minY: -120, spanX: 400, spanY: 240 })
  /** A camera move in progress (fit view, making room for the panel), eased over a moment. */
  const glide = useRef<{ from: XY; to: XY; start: number; ms: number } | null>(null)

  const scale = seaScale(cam.zoom, dpr)
  /** Rounds a CSS length to a whole screen pixel, so text placed there stays sharp. */
  const snap = (css: number) => Math.round(css * dpr) / dpr
  const currentView = () => viewOf(camRef.current, sizeRef.current.w, sizeRef.current.h, dprRef.current)

  /** Moves the camera, gliding there unless `jump`. Zoom always changes at once: a sea pixel is never a fraction of a screen pixel. */
  const moveCamera = useCallback((to: Camera, jump = false) => {
    const from = camRef.current
    if (jump || (from.x === to.x && from.y === to.y)) {
      glide.current = null
      camRef.current = to
      setCam(to)
      return
    }
    glide.current = { from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y }, start: performance.now(), ms: 260 }
    if (from.zoom !== to.zoom) {
      camRef.current = { ...from, zoom: to.zoom }
      setCam(camRef.current)
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  // Track the size of the window.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const update = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) setSize({ w: r.width, h: r.height })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Give every project a place on the sea.
  const ships: ChartShip[] = useMemo(() => {
    const list = Object.values(projects)
    const positions = layout.current.positions
    const missing = list.filter((p) => !positions[p.id]).map((p) => p.id)
    if (missing.length > 0) {
      Object.assign(positions, placeNew(missing, Object.values(positions)))
      saveLayoutSoon()
    }
    return list.map((project) => ({ project, pos: positions[project.id] ?? { x: 0, y: 0 } }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, layout, layoutVersion, saveLayoutSoon, posTick])

  const shipsRef = useRef(ships)
  shipsRef.current = ships

  // Close the panel if its project is deleted from outside the app.
  useEffect(() => {
    if (openId && shipLog.loaded && !projects[openId]) setOpenId(null)
  }, [openId, shipLog.loaded, projects])

  /** Frames every vessel in the window at the closest zoom that fits them all. */
  const fitView = useCallback(
    (jump = false) => {
      const targets = shipsRef.current
      const { w, h } = sizeRef.current
      if (targets.length === 0) {
        moveCamera({ x: 0, y: 0, zoom: DEFAULT_ZOOM }, jump)
        return
      }
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      for (const s of targets) {
        minX = Math.min(minX, s.pos.x - 44)
        maxX = Math.max(maxX, s.pos.x + 44)
        minY = Math.min(minY, s.pos.y - 46)
        maxY = Math.max(maxY, s.pos.y + 24)
      }
      const availW = Math.max(240, w - 60)
      const availH = Math.max(200, h - 118)
      let zoom: number = ZOOMS[0]
      for (const z of [2, 3, 4]) {
        const sc = seaScale(z, dprRef.current)
        if ((maxX - minX) * sc <= availW && (maxY - minY) * sc <= availH) zoom = z
      }
      moveCamera({ x: (minX + maxX) / 2, y: (minY + maxY) / 2, zoom }, jump)
    },
    [moveCamera],
  )

  // Frame the chart once each time a folder is opened.
  const fittedVersion = useRef(-1)
  useEffect(() => {
    if (!shipLog.loaded || fittedVersion.current === layoutVersion) return
    fittedVersion.current = layoutVersion
    fitView(true)
    engineRef.current?.resetAndSeed(shipsRef.current)
    setShown(true)
  }, [shipLog.loaded, layoutVersion, fitView])

  // The animation loop: sails the ships, draws the sea and the corner chart, and keeps each vessel's
  // label and click target on top of it. It moves those directly rather than through React.
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    const engine = engineRef.current!

    const draw = (t: number) => {
      const dt = Math.min(0.05, Math.max(0, (t - last) / 1000))
      last = t

      const g = glide.current
      if (g) {
        const k = Math.min(1, (performance.now() - g.start) / g.ms)
        const e = 1 - Math.pow(1 - k, 3)
        const next = { x: g.from.x + (g.to.x - g.from.x) * e, y: g.from.y + (g.to.y - g.from.y) * e, zoom: camRef.current.zoom }
        camRef.current = next
        setCam(next)
        if (k >= 1) glide.current = null
      }

      const curShips = shipsRef.current
      engine.step(curShips, dt, { hoverId: hoverIdRef.current, draggingId: draggingIdRef.current })

      const cv = canvasRef.current
      const { w, h } = sizeRef.current
      if (cv && w > 0 && h > 0) {
        const v = viewOf(camRef.current, w, h, dprRef.current)
        if (cv.width !== v.w || cv.height !== v.h) {
          cv.width = v.w
          cv.height = v.h
          cv.style.width = `${v.w * v.scale}px`
          cv.style.height = `${v.h * v.scale}px`
        }
        cv.style.transform = `translate(${v.shiftX}px, ${v.shiftY}px)`
        const ctx = cv.getContext('2d')
        if (ctx) {
          const live = engine.render(ctx, v.w, v.h, {
            ships: curShips,
            originX: v.originX,
            originY: v.originY,
            selectedId: openIdRef.current,
            hoverId: hoverIdRef.current,
          })

          const rects: PlateRect[] = []
          for (const ship of live) {
            const id = ship.project.id
            const el = markerEls.current.get(id)
            if (!el) continue
            const mx = ship.sx * v.scale + v.shiftX
            const my = ship.sy * v.scale + v.shiftY
            el.style.transform = `translate(${mx}px, ${my}px)`
            if (!el.dataset.placed) {
              el.dataset.placed = '1'
              el.style.visibility = 'visible'
            }
            const box = plateBoxes.current.get(id)
            if (!box) continue
            const hit = HIT[ship.project.stage]
            const x0 = mx - (hit.w / 2) * v.scale + box.left
            const y0 = my - hit.up * v.scale + box.top
            const held = id === openIdRef.current || id === draggingIdRef.current
            const rank = held ? 0 : id === hoverIdRef.current ? 1 : canSail(ship.project.stage, ship.project.status) ? 3 : 2
            rects.push({ id, rank, x0, y0, x1: x0 + box.w, y1: y0 + box.h })
          }

          // Keep the nameplates off each other: a sailing ship's plate ducks under the ones it passes.
          const drops = declutter(rects, plateDrops.current, uiPixel(dprRef.current), dprRef.current)
          for (const [id, dy] of drops) {
            if ((plateDrops.current.get(id) ?? 0) === dy) continue
            const plate = markerEls.current.get(id)?.firstElementChild as HTMLElement | null
            if (plate) plate.style.transform = dy ? `translateY(${dy}px)` : ''
          }
          plateDrops.current = drops

          const mctx = minimapRef.current?.getContext('2d')
          if (mctx) {
            minimapBoundsRef.current = minimapPainter.current!.draw(
              mctx,
              live,
              curShips.map((s) => s.pos),
              { x: v.originX - v.shiftX / v.scale, y: v.originY - v.shiftY / v.scale, w: w / v.scale, h: h / v.scale },
              openIdRef.current,
            )
          }
        }
      }

      raf = requestAnimationFrame(draw)
    }

    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  // Centre each label under its vessel, on a whole screen pixel so the pixel font stays sharp.
  useLayoutEffect(() => {
    plateBoxes.current.clear()
    for (const [id, el] of markerEls.current) {
      const plate = el.firstElementChild as HTMLElement | null
      if (!plate) continue
      const left = snap((el.offsetWidth - plate.offsetWidth) / 2)
      plate.style.left = `${left}px`
      plateBoxes.current.set(id, { left, top: plate.offsetTop, w: plate.offsetWidth, h: plate.offsetHeight })
    }
  })

  // ---- Selection, keeping clear of the panel, and new projects ---------------

  const openPanel = useCallback(
    (id: string) => {
      setOpenId(id)
      const anchor = layout.current.positions[id]
      if (!anchor) return
      const pos = engineRef.current?.livePosition(id, anchor) ?? anchor
      const { w, h } = sizeRef.current
      const v = viewOf(camRef.current, w, h, dprRef.current)
      const clear = PANEL_CLEAR * uiPixel(dprRef.current)
      // If the vessel would be hidden behind the panel, slide the sea left until it isn't.
      const overlap = worldToCss(v, pos.x, pos.y).x + 90 - (w - clear)
      if (overlap > 0 && w > clear + 240) {
        const from = glide.current?.to ?? camRef.current
        moveCamera({ x: from.x + overlap / v.scale, y: from.y, zoom: camRef.current.zoom })
      }
    },
    [layout, moveCamera],
  )

  const openNameBoxAt = useCallback(
    (clientX: number, clientY: number) => {
      const bounds = stageRef.current?.getBoundingClientRect()
      if (!bounds) return
      const left = clientX - bounds.left
      const top = clientY - bounds.top
      setOpenId(null)
      nameBox.open({ left, top, at: cssToWorld(currentView(), left, top) })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nameBox],
  )

  const openNameBoxInCenter = useCallback(() => {
    const bounds = stageRef.current?.getBoundingClientRect()
    if (bounds) openNameBoxAt(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
  }, [openNameBoxAt])

  const createProject = async (title: string) => {
    const at = nameBox.box?.at
    nameBox.close()
    if (!at) return
    const project = await shipLog.create(title)
    if (!project) return
    const pos = { x: Math.round(at.x), y: Math.round(at.y) }
    layout.current.positions[project.id] = pos
    setPosTick((t) => t + 1)
    engineRef.current?.dropInNewShip(project.id, pos, project.stage)
    saveLayoutSoon()
    openPanel(project.id)
  }

  const handleProjectChange = useCallback(
    (next: Project) => {
      const prev = projects[next.id]
      if (prev && (prev.stage !== next.stage || (prev.status !== next.status && next.status !== 'active'))) {
        engineRef.current?.clearWake(next.id)
      }
      updateProject(next)
    },
    [projects, updateProject],
  )

  // ---- Panning the sea, dragging vessels, zooming -----------------------------

  const dragRef = useRef<DragState | null>(null)

  const beginShipPointerDown = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0) return
    e.stopPropagation()
    nameBox.close()
    const anchor = layout.current.positions[id] ?? { x: 0, y: 0 }
    const live = engineRef.current?.livePosition(id, anchor) ?? anchor
    dragRef.current = { kind: 'ship', id, startX: e.clientX, startY: e.clientY, origPos: { ...live }, moved: false }
  }

  const onStagePointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || e.target !== canvasRef.current) return
    glide.current = null
    dragRef.current = {
      kind: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origCam: { x: camRef.current.x, y: camRef.current.y },
      moved: false,
    }
  }

  const onStagePointerMove = (e: ReactPointerEvent) => {
    const d = dragRef.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.moved) {
      if (Math.hypot(dx, dy) <= 3) return
      d.moved = true
      if (d.kind === 'ship') {
        draggingIdRef.current = d.id
        setDraggingId(d.id)
      } else {
        setPanning(true)
      }
      stageRef.current?.setPointerCapture(e.pointerId)
    }
    const sc = seaScale(camRef.current.zoom, dprRef.current)
    if (d.kind === 'ship') {
      const nextPos = { x: Math.round(d.origPos.x + dx / sc), y: Math.round(d.origPos.y + dy / sc) }
      layout.current.positions[d.id] = nextPos
      engineRef.current?.moveCarriedShip(d.id, nextPos)
      setPosTick((t) => t + 1)
    } else {
      const next = { x: d.origCam.x - dx / sc, y: d.origCam.y - dy / sc, zoom: camRef.current.zoom }
      camRef.current = next
      setCam(next)
    }
  }

  const finishPointer = (e: ReactPointerEvent) => {
    const d = dragRef.current
    if (!d) return
    dragRef.current = null
    draggingIdRef.current = null
    setDraggingId(null)
    setPanning(false)
    if (stageRef.current?.hasPointerCapture(e.pointerId)) {
      stageRef.current.releasePointerCapture(e.pointerId)
    }
    if (d.kind === 'ship') {
      if (d.moved) saveLayoutSoon()
      else openPanel(d.id)
    } else if (!d.moved) {
      setOpenId(null)
      nameBox.dismiss()
    }
  }

  const onSeaDoubleClick = (e: ReactMouseEvent) => {
    if (e.target === canvasRef.current) openNameBoxAt(e.clientX, e.clientY)
  }

  /** Steps the zoom in or out, keeping the sea under `anchor` (a point in the window) where it is. */
  const stepZoom = useCallback(
    (delta: number, anchor?: XY) => {
      const prev = glide.current ? { ...camRef.current, ...glide.current.to } : camRef.current
      const idx = ZOOMS.indexOf(prev.zoom as (typeof ZOOMS)[number])
      const zoom = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (idx === -1 ? 1 : idx) + delta))]
      if (zoom === prev.zoom) return
      const { w, h } = sizeRef.current
      const at = anchor ?? { x: w / 2, y: h / 2 }
      const world = cssToWorld(viewOf(prev, w, h, dprRef.current), at.x, at.y)
      moveCamera(cameraFor(world, at, w, h, zoom, dprRef.current), true)
    },
    [moveCamera],
  )

  const onWheel = (e: ReactWheelEvent) => {
    const target = e.target as HTMLElement
    if (target !== canvasRef.current && !target.closest('.ship-marker')) return
    const bounds = stageRef.current?.getBoundingClientRect()
    if (!bounds || e.deltaY === 0) return
    stepZoom(e.deltaY < 0 ? 1 : -1, { x: e.clientX - bounds.left, y: e.clientY - bounds.top })
  }

  // Clicking or dragging on the corner chart moves the camera there.
  const minimapDrag = useRef(false)
  const panFromMinimap = (e: ReactPointerEvent<HTMLCanvasElement>, jump: boolean) => {
    const r = e.currentTarget.getBoundingClientRect()
    const nx = (e.clientX - r.left) / r.width
    const ny = (e.clientY - r.top) / r.height
    const b = minimapBoundsRef.current
    moveCamera({ x: b.minX + nx * b.spanX, y: b.minY + ny * b.spanY, zoom: camRef.current.zoom }, jump)
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        nameBox.close()
        setOpenId(null)
      } else if (event.ctrlKey && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        openNameBoxInCenter()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [nameBox, openNameBoxInCenter])

  // ---- Render ---------------------------------------------------------------

  const { counts, shippedCount } = useMemo(() => {
    const c = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>
    let shipped = 0
    for (const p of Object.values(projects)) {
      c[p.status]++
      if (p.stage === 'shipped') shipped++
    }
    return { counts: c, shippedCount: shipped }
  }, [projects])

  const open = openId ? projects[openId] : undefined
  const isEmpty = shipLog.loaded && Object.keys(projects).length === 0
  const viewClass = [
    'shiplog-view',
    open ? 'details-open' : '',
    shown ? 'shown' : '',
    panning ? 'panning' : '',
    draggingId ? 'dragging-ship' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      ref={stageRef}
      className={viewClass}
      onPointerDown={onStagePointerDown}
      onPointerMove={onStagePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      onWheel={onWheel}
    >
      <canvas ref={canvasRef} className="sea-canvas" onDoubleClick={onSeaDoubleClick} />

      {/* One button per vessel: the part you click and drag, with its nameplate hanging below. */}
      <div className="ship-layer">
        {ships.map(({ project: p }) => {
          const hit = HIT[p.stage]
          const expanded = openId === p.id || hoverId === p.id
          const stale = isStale(p, now)
          return (
            <button
              key={p.id}
              ref={(el) => {
                if (el) markerEls.current.set(p.id, el)
                else markerEls.current.delete(p.id)
              }}
              type="button"
              className={`ship-marker stage-${p.stage} status-${p.status}${openId === p.id ? ' selected' : ''}${draggingId === p.id ? ' carried' : ''}`}
              data-id={p.id}
              data-stage={p.stage}
              data-status={p.status}
              aria-label={`${p.title} (${STAGE_LABEL[p.stage]}, ${STATUS_META[p.status].label})`}
              style={{
                width: `${hit.w * scale}px`,
                height: `${(hit.up + hit.down) * scale}px`,
                marginLeft: `${(-hit.w / 2) * scale}px`,
                marginTop: `${-hit.up * scale}px`,
              }}
              onPointerDown={(e) => beginShipPointerDown(e, p.id)}
              onPointerEnter={() => setHoverId(p.id)}
              onPointerLeave={() => setHoverId((cur) => (cur === p.id ? null : cur))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  openPanel(p.id)
                }
              }}
            >
              <span className="plate">
                <span className="plate-row">
                  <i className="pip" style={{ '--c': p.stage === 'shipped' && p.status === 'active' ? SHIPPED_COLOR : STATUS_META[p.status].color } as CSSProperties} />
                  <span className="plate-name">{p.title || 'Untitled'}</span>
                  {stale && <PixelIcon className="plate-stale" rows={STALE_ICON} colors={{ k: 'currentColor' }} />}
                  {p.status === 'blocked' && <b className="plate-tag">Blocked</b>}
                </span>
                {expanded && p.next && p.status !== 'dropped' && <span className="plate-next">{`\u25b8 ${p.next}`}</span>}
              </span>
            </button>
          )
        })}
      </div>

      <div className="hud-panel toolbar" onPointerDown={(e) => e.stopPropagation()}>
        <div className="brand">
          <PixelIcon rows={BRAND_ICON} colors={{ k: INK, w: '#fdf8ea', b: '#925a36', g: '#eab434' }} />
          <span>ShipLog</span>
        </div>
        <button className="btn primary" onClick={openNameBoxInCenter} title="New project (Ctrl+N)">
          + New
        </button>
        <button className="btn" onClick={shipLog.openFolder} title={`Open ${dataDir}`}>
          <PixelIcon rows={FOLDER_ICON} colors={{ k: INK, f: '#eab434' }} />
          {shortPath(dataDir) || '\u2026'}
        </button>
        <button
          className="btn quiet"
          onClick={() => void shipLog.chooseFolder()}
          title="Switch to another folder, or pick an empty one to start a new chart"
        >
          Change
        </button>
      </div>

      {Object.keys(projects).length > 0 && (
        <div className="hud-panel counts" onPointerDown={(e) => e.stopPropagation()}>
          <span className="count shipped-count" title="Shipped projects in your fleet">
            <i className="pip" style={{ '--c': SHIPPED_COLOR } as CSSProperties} />
            {shippedCount} <span className="count-label">shipped</span>
          </span>
          {STATUSES.filter((s) => counts[s] > 0).map((s) => (
            <span key={s} className="count" title={STATUS_META[s].hint}>
              <i className="pip" style={{ '--c': STATUS_META[s].color } as CSSProperties} />
              {counts[s]} <span className="count-label">{STATUS_META[s].label.toLowerCase()}</span>
            </span>
          ))}
        </div>
      )}

      <div className="dock">
        <div className="hud-panel zoom-bar" onPointerDown={(e) => e.stopPropagation()}>
          <button className="btn square" onClick={() => stepZoom(-1)} disabled={cam.zoom <= ZOOMS[0]} title="Zoom out" aria-label="Zoom out">
            {'\u2212'}
          </button>
          <span className="zoom-readout">{cam.zoom}×</span>
          <button
            className="btn square"
            onClick={() => stepZoom(1)}
            disabled={cam.zoom >= ZOOMS[ZOOMS.length - 1]}
            title="Zoom in"
            aria-label="Zoom in"
          >
            +
          </button>
          <button className="btn" onClick={() => fitView()} title="Fit all vessels in view" aria-label="Fit view">
            Fit
          </button>
        </div>
        <div className="hint-bar">Double-click the sea to add a project · drag to arrange</div>
      </div>

      <div className="hud-panel minimap-wrap" onPointerDown={(e) => e.stopPropagation()}>
        <canvas
          ref={minimapRef}
          className="minimap"
          width={MINIMAP_W}
          height={MINIMAP_H}
          style={{ width: `calc(var(--u) * ${MINIMAP_W})`, height: `calc(var(--u) * ${MINIMAP_H})` }}
          aria-label="Sea chart minimap"
          onPointerDown={(e) => {
            minimapDrag.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            panFromMinimap(e, false)
          }}
          onPointerMove={(e) => {
            if (minimapDrag.current) panFromMinimap(e, true)
          }}
          onPointerUp={(e) => {
            minimapDrag.current = false
            if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
          }}
        />
      </div>

      {isEmpty && !nameBox.box && (
        <div className="empty-state" style={{ left: `${snap((size.w - 170 * uiPixel(dpr)) / 2)}px`, top: `${snap(size.h * 0.3)}px` }}>
          <div className="hud-panel empty-card">
            <div className="empty-state-title">Open waters</div>
            <div>Double-click anywhere on the sea to drop your first idea.</div>
          </div>
        </div>
      )}

      {nameBox.box && (
        <NameBox
          left={snap(nameBox.box.left)}
          top={snap(nameBox.box.top)}
          placeholder="Name your project…"
          isFresh={nameBox.isFresh}
          onSubmit={(name) => void createProject(name)}
          onCancel={nameBox.close}
        />
      )}

      {open && (
        <DetailsPanel
          key={open.id}
          project={open}
          now={now}
          onChange={handleProjectChange}
          onClose={() => setOpenId(null)}
          onTrash={() => void shipLog.trash(open.id).then((gone) => gone && setOpenId(null))}
          onOpenFile={() => shipLog.openFile(open.id)}
        />
      )}
    </div>
  )
}
