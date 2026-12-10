import { useEffect, useRef, type CSSProperties } from 'react'
import type { Stage, Status } from '../../shared/types'
import { liveryFor } from './seaEngine'
import { paintVessel } from './gfx/portrait'

interface Props {
  /** The project whose colours the vessel flies. */
  id: string
  stage: Stage
  status: Status
  /** Size in sea pixels. On screen each one is a panel pixel. */
  width: number
  height: number
  /** Float it on a patch of sea instead of leaving the background clear. */
  sea?: boolean
  className?: string
}

/** A still picture of a project's vessel, for the panels. */
export default function VesselIcon({ id, stage, status, width, height, sea = false, className }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (ref.current) paintVessel(ref.current, stage, status, liveryFor(id, stage, status), sea)
  }, [id, stage, status, sea, width, height])
  const style = { width: `calc(var(--u) * ${width})`, height: `calc(var(--u) * ${height})` } as CSSProperties
  return <canvas ref={ref} className={`vessel-icon${className ? ` ${className}` : ''}`} width={width} height={height} style={style} aria-hidden />
}
