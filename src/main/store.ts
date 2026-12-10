import { promises as fsp, watch, type FSWatcher } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { shell } from 'electron'
import { parseProject, serializeProject, uniqueId } from '../shared/format'
import type { Change, Layout, Project, Snapshot, XY } from '../shared/types'

const EXT = '.md'
const META_DIR = '.shiplog'

const WELCOME = `# Welcome
stage: idea
status: active
next: double-click open water to add your first project

Every vessel on the sea is a plain markdown file in this folder, so you can
edit it here or in any text editor. The header lines drive the chart:

  stage:  idea, building, shipped
  status: active, paused, blocked, dropped
  next:   the next step

Everything below the blank line is free-form markdown notes. Delete this
project whenever you like.
`

/** Ids come from the renderer; never let one escape the data folder. */
export function isSafeId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 200 &&
    id.trim() === id &&
    !id.startsWith('.') &&
    !/[\\/:*?"<>|\u0000-\u001f]/.test(id)
  )
}

function isNotFound(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT'
}

function isXY(v: unknown): v is XY {
  const p = v as XY
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y)
}

const round = (n: number) => Math.round(n)

/** Keeps only well-formed entries, so a hand-edited or stale layout file can't break the app. */
function cleanLayout(raw: unknown): Layout {
  const input = (raw ?? {}) as Partial<Layout>
  const positions: Record<string, XY> = {}
  for (const [id, pos] of Object.entries(input.positions ?? {})) {
    if (isSafeId(id) && isXY(pos)) positions[id] = { x: round(pos.x), y: round(pos.y) }
  }
  return { positions }
}

/**
 * The data folder: one `<id>.md` per project, plus `.shiplog/layout.json` for ship
 * positions (kept separate so dragging vessels never rewrites your notes).
 */
export class ShipLogStore {
  /** Recent contents we wrote ourselves, so the watcher can ignore its own echoes. */
  private recentWrites = new Map<string, string[]>()
  private lineEndings = new Map<string, string>()
  private known = new Set<string>()
  private timers = new Map<string, NodeJS.Timeout>()
  private watcher: FSWatcher | null = null

  constructor(
    readonly dataDir: string,
    private readonly emit: (change: Change) => void,
  ) {}

  private file(id: string): string {
    return path.join(this.dataDir, id + EXT)
  }

  private get layoutFile(): string {
    return path.join(this.dataDir, META_DIR, 'layout.json')
  }

  async open(): Promise<void> {
    await fsp.mkdir(this.dataDir, { recursive: true })
    const metaDir = path.join(this.dataDir, META_DIR)
    const fresh = !(await this.exists(metaDir)) && (await this.listIds()).length === 0
    await fsp.mkdir(metaDir, { recursive: true })
    if (fresh) {
      await fsp.writeFile(this.file('welcome'), WELCOME.replace(/\n/g, os.EOL), 'utf8')
      await this.saveLayout({ positions: { welcome: { x: 0, y: 0 } } })
    }
    this.startWatching()
  }

  close(): void {
    this.watcher?.close()
    this.watcher = null
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  async snapshot(): Promise<Snapshot> {
    const ids = await this.listIds()
    const projects = (await Promise.all(ids.map((id) => this.read(id)))).filter((p): p is Project => p !== null)
    return { dataDir: this.dataDir, projects, layout: await this.readLayout() }
  }

  /** Writes the project (skipping the write if nothing changed) and returns the file's mtime. */
  async save(project: Project): Promise<number> {
    const file = this.file(project.id)
    const text = serializeProject(project, this.lineEndings.get(project.id) ?? os.EOL)
    let current: string | null = null
    try {
      current = await fsp.readFile(file, 'utf8')
    } catch (err) {
      if (!isNotFound(err)) throw err
    }
    if (current?.replace(/^\uFEFF/, '') !== text) {
      this.remember(project.id, text)
      await fsp.writeFile(file, text, 'utf8')
    }
    this.known.add(project.id)
    return (await fsp.stat(file)).mtimeMs
  }

  async create(title: string): Promise<Project> {
    const taken = new Set((await this.listIds()).map((id) => id.toLowerCase()))
    const clean = title.replace(/\s+/g, ' ').trim() || 'Untitled'
    for (;;) {
      const id = uniqueId(clean, taken)
      const project: Project = {
        id,
        title: clean,
        stage: 'idea',
        status: 'paused',
        next: '',
        notes: '',
        touchedAt: 0,
      }
      const text = serializeProject(project, os.EOL)
      try {
        // 'wx' fails if the file already exists, so a racing create can't clobber a project.
        await fsp.writeFile(this.file(id), text, { encoding: 'utf8', flag: 'wx' })
        this.remember(id, text)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
          taken.add(id.toLowerCase())
          continue
        }
        throw err
      }
      this.known.add(id)
      this.lineEndings.set(id, os.EOL)
      project.touchedAt = (await fsp.stat(this.file(id))).mtimeMs
      return project
    }
  }

  /** Moves the file to Trash rather than permanently deleting it. */
  async trash(id: string): Promise<void> {
    await shell.trashItem(this.file(id))
    this.known.delete(id)
  }

  async saveLayout(layout: Layout): Promise<void> {
    await fsp.mkdir(path.dirname(this.layoutFile), { recursive: true })
    await fsp.writeFile(this.layoutFile, JSON.stringify(cleanLayout(layout), null, 2) + '\n', 'utf8')
  }

  filePath(id: string): string {
    return this.file(id)
  }

  private async readLayout(): Promise<Layout> {
    try {
      return cleanLayout(JSON.parse(await fsp.readFile(this.layoutFile, 'utf8')))
    } catch {
      return { positions: {} }
    }
  }

  private async listIds(): Promise<string[]> {
    const entries = await fsp.readdir(this.dataDir, { withFileTypes: true })
    return entries
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(EXT) && !e.name.startsWith('.'))
      .map((e) => e.name.slice(0, -EXT.length))
      .filter(isSafeId)
  }

  private async readRaw(id: string): Promise<{ text: string; mtime: number } | null> {
    try {
      const file = this.file(id)
      const [text, stat] = await Promise.all([fsp.readFile(file, 'utf8'), fsp.stat(file)])
      return { text: text.replace(/^\uFEFF/, ''), mtime: stat.mtimeMs }
    } catch (err) {
      if (isNotFound(err)) return null
      throw err
    }
  }

  private async read(id: string): Promise<Project | null> {
    const raw = await this.readRaw(id)
    if (!raw) return null
    this.known.add(id)
    this.lineEndings.set(id, raw.text.includes('\r\n') ? '\r\n' : '\n')
    return { id, ...parseProject(raw.text, id), touchedAt: raw.mtime }
  }

  private remember(id: string, text: string): void {
    const list = this.recentWrites.get(id) ?? []
    list.push(text)
    if (list.length > 5) list.shift()
    this.recentWrites.set(id, list)
  }

  private async exists(p: string): Promise<boolean> {
    try {
      await fsp.access(p)
      return true
    } catch {
      return false
    }
  }

  private startWatching(): void {
    try {
      this.watcher = watch(this.dataDir, (_event, filename) => {
        if (!filename) {
          void this.rescan()
          return
        }
        const name = filename.toString()
        if (!name.toLowerCase().endsWith(EXT) || name.startsWith('.') || name.includes(path.sep)) return
        const id = name.slice(0, -EXT.length)
        if (!isSafeId(id)) return
        clearTimeout(this.timers.get(id))
        this.timers.set(
          id,
          setTimeout(() => {
            this.timers.delete(id)
            this.onFileEvent(id).catch((err) => console.error('[shiplog] failed to reload', id, err))
          }, 120),
        )
      })
      this.watcher.on('error', (err) => console.error('[shiplog] watcher error', err))
    } catch (err) {
      console.error('[shiplog] could not watch', this.dataDir, err)
    }
  }

  private async onFileEvent(id: string): Promise<void> {
    const raw = await this.readRaw(id)
    if (!raw) {
      if (this.known.delete(id)) this.emit({ updated: [], removed: [id] })
      return
    }
    if (this.recentWrites.get(id)?.includes(raw.text)) return
    // Someone else changed it, so our old writes no longer describe the file.
    this.recentWrites.delete(id)
    this.known.add(id)
    this.lineEndings.set(id, raw.text.includes('\r\n') ? '\r\n' : '\n')
    this.emit({ updated: [{ id, ...parseProject(raw.text, id), touchedAt: raw.mtime }], removed: [] })
  }

  private async rescan(): Promise<void> {
    const ids = new Set(await this.listIds())
    const removed = [...this.known].filter((id) => !ids.has(id))
    for (const id of removed) this.known.delete(id)
    const updated = (await Promise.all([...ids].map((id) => this.read(id)))).filter((p): p is Project => p !== null)
    this.emit({ updated, removed })
  }
}
