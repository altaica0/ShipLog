/** How far along a project is. */
export const STAGES = ['idea', 'building', 'shipped'] as const
export type Stage = (typeof STAGES)[number]

/** Whether a project is moving right now. */
export const STATUSES = ['active', 'paused', 'blocked', 'dropped'] as const
export type Status = (typeof STATUSES)[number]

/** Everything stored in a project's text file. */
export interface ProjectFields {
  title: string
  stage: Stage
  status: Status
  next: string
  notes: string
}

export interface Project extends ProjectFields {
  /** File name without the .md extension. Stable even if the title changes. */
  id: string
  /** Last modified time of the file, in ms. */
  touchedAt: number
}

export interface XY {
  x: number
  y: number
}

export interface Layout {
  /** Ship positions on the sea chart (world coordinates), by project id. */
  positions: Record<string, XY>
}

export interface Snapshot {
  dataDir: string
  projects: Project[]
  layout: Layout
}

/** Pushed from the main process when files change outside the app (e.g. edited in Notepad). */
export interface Change {
  updated: Project[]
  removed: string[]
}

/** The API the preload script exposes to the renderer as `window.shiplog`. */
export interface ShipLogApi {
  load(): Promise<Snapshot>
  /** Writes the project file and returns its new modified time. */
  save(project: Project): Promise<number>
  create(title: string): Promise<Project>
  trash(id: string): Promise<void>
  saveLayout(layout: Layout): Promise<void>
  openFile(id: string): Promise<void>
  openFolder(): Promise<void>
  /** Lets the user pick a different data folder. Resolves null if they cancel. */
  chooseFolder(): Promise<Snapshot | null>
  onChange(listener: (change: Change) => void): () => void
}
