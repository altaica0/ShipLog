import type { XY } from '../../shared/types'

/**
 * Where the camera is looking, and the arithmetic that keeps the picture rock steady.
 *
 * The sea is drawn on a grid of whole sea pixels, and every sea pixel covers a whole number of
 * screen pixels, whatever the display scaling. The camera itself can sit between sea pixels: the
 * canvas is drawn from the nearest whole sea pixel and then nudged by the remainder, so panning
 * glides one screen pixel at a time while everything on the sea keeps its place relative to
 * everything else.
 */

export interface Camera {
  /** World coordinate at the centre of the window. */
  x: number
  y: number
  /** Roughly how many CSS pixels one sea pixel covers: one of ZOOMS. */
  zoom: number
}

export const ZOOMS = [2, 3, 4, 5] as const
export const DEFAULT_ZOOM = 3

export interface View {
  /** CSS pixels per sea pixel. */
  scale: number
  /** World coordinate of the canvas's top-left sea pixel. Whole numbers. */
  originX: number
  originY: number
  /** How far the canvas is nudged up and left, in CSS pixels, so the camera can rest between sea pixels. */
  shiftX: number
  shiftY: number
  /** Size of the canvas in sea pixels. */
  w: number
  h: number
}

/** Screen pixels per sea pixel: the zoom level rounded to whole device pixels. */
function devicePixels(zoom: number, dpr: number): number {
  return Math.max(1, Math.round(zoom * dpr))
}

/** CSS pixels one sea pixel covers at a zoom level. */
export function seaScale(zoom: number, dpr: number): number {
  const d = dpr > 0 ? dpr : 1
  return devicePixels(zoom, d) / d
}

/** CSS pixels one pixel of the panels and labels covers: as near to 2 as whole device pixels allow. */
export function uiPixel(dpr: number): number {
  const d = dpr > 0 ? dpr : 1
  return Math.max(1, Math.round(2 * d)) / d
}

export function viewOf(cam: Camera, cssW: number, cssH: number, dpr: number): View {
  const d = dpr > 0 ? dpr : 1
  const k = devicePixels(cam.zoom, d)
  const scale = k / d
  // The window's top-left corner in world units, snapped to a whole device pixel.
  const left = Math.round((cam.x - cssW / (2 * scale)) * k)
  const top = Math.round((cam.y - cssH / (2 * scale)) * k)
  const originX = Math.floor(left / k)
  const originY = Math.floor(top / k)
  return {
    scale,
    originX,
    originY,
    shiftX: -(left - originX * k) / d,
    shiftY: -(top - originY * k) / d,
    w: Math.ceil(cssW / scale) + 1,
    h: Math.ceil(cssH / scale) + 1,
  }
}

export function worldToCss(v: View, wx: number, wy: number): XY {
  return { x: (wx - v.originX) * v.scale + v.shiftX, y: (wy - v.originY) * v.scale + v.shiftY }
}

export function cssToWorld(v: View, cx: number, cy: number): XY {
  return { x: (cx - v.shiftX) / v.scale + v.originX, y: (cy - v.shiftY) / v.scale + v.originY }
}

/** Where the camera has to be for a world point to sit under a given point of the window. */
export function cameraFor(world: XY, css: XY, cssW: number, cssH: number, zoom: number, dpr: number): Camera {
  const scale = seaScale(zoom, dpr)
  return { x: world.x - (css.x - cssW / 2) / scale, y: world.y - (css.y - cssH / 2) / scale, zoom }
}
