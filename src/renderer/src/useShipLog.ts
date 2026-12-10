import { useCallback, useEffect, useRef, useState } from 'react'
import type { Layout, Project, Snapshot } from '../../shared/types'

const SAVE_DELAY = 350

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)
}

/**
 * All project data and saving. Projects update on screen immediately and write to
 * disk shortly after; external edits (e.g. Notepad) flow back in and win.
 */
export function useShipLog() {
  const [dataDir, setDataDir] = useState('')
  const [projects, setProjects] = useState<Record<string, Project>>({})
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Bumped when the whole layout is replaced (first load, folder change). */
  const [layoutVersion, setLayoutVersion] = useState(0)

  const projectsRef = useRef(projects)
  useEffect(() => {
    projectsRef.current = projects
  }, [projects])

  const layout = useRef<Layout>({ positions: {} })
  const pendingSaves = useRef(new Map<string, Project>())
  const saveTimers = useRef(new Map<string, number>())
  const layoutTimer = useRef<number | undefined>(undefined)

  const cancelSave = useCallback((id: string) => {
    pendingSaves.current.delete(id)
    window.clearTimeout(saveTimers.current.get(id))
    saveTimers.current.delete(id)
  }, [])

  const flushSave = useCallback(
    (id: string) => {
      const project = pendingSaves.current.get(id)
      cancelSave(id)
      if (!project) return
      window.shiplog
        .save(project)
        .then((touchedAt) =>
          setProjects((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], touchedAt } } : prev)),
        )
        .catch((err) => setError(`Couldn’t save “${project.title}”: ${errorMessage(err)}`))
    },
    [cancelSave],
  )

  const flushAll = useCallback(() => {
    for (const id of [...pendingSaves.current.keys()]) flushSave(id)
  }, [flushSave])

  const updateProject = useCallback(
    (project: Project) => {
      setProjects((prev) => ({ ...prev, [project.id]: project }))
      projectsRef.current = { ...projectsRef.current, [project.id]: project }
      pendingSaves.current.set(project.id, project)
      window.clearTimeout(saveTimers.current.get(project.id))
      saveTimers.current.set(
        project.id,
        window.setTimeout(() => flushSave(project.id), SAVE_DELAY),
      )
    },
    [flushSave],
  )

  const saveLayoutSoon = useCallback(() => {
    window.clearTimeout(layoutTimer.current)
    layoutTimer.current = window.setTimeout(() => {
      window.shiplog
        .saveLayout({ positions: layout.current.positions })
        .catch((err) => setError(`Couldn’t save positions: ${errorMessage(err)}`))
    }, 300)
  }, [])

  useEffect(() => {
    window.addEventListener('beforeunload', flushAll)
    return () => window.removeEventListener('beforeunload', flushAll)
  }, [flushAll])

  const applySnapshot = useCallback((snapshot: Snapshot) => {
    layout.current = { positions: { ...snapshot.layout.positions } }
    const next = Object.fromEntries(snapshot.projects.map((p) => [p.id, p]))
    projectsRef.current = next
    setDataDir(snapshot.dataDir)
    setProjects(next)
    setLayoutVersion((v) => v + 1)
    setLoaded(true)
  }, [])

  useEffect(() => {
    let alive = true
    window.shiplog
      .load()
      .then((snapshot) => alive && applySnapshot(snapshot))
      .catch((err) => setError(`Couldn’t load your projects: ${errorMessage(err)}`))
    const stop = window.shiplog.onChange(({ updated, removed }) => {
      for (const p of updated) cancelSave(p.id)
      for (const id of removed) cancelSave(id)
      const next = { ...projectsRef.current }
      for (const p of updated) next[p.id] = p
      for (const id of removed) delete next[id]
      projectsRef.current = next
      setProjects(next)
    })
    return () => {
      alive = false
      stop()
    }
  }, [applySnapshot, cancelSave])

  const create = useCallback(async (title: string): Promise<Project | null> => {
    try {
      const project = await window.shiplog.create(title)
      projectsRef.current = { ...projectsRef.current, [project.id]: project }
      setProjects((prev) => ({ ...prev, [project.id]: project }))
      return project
    } catch (err) {
      setError(`Couldn’t create “${title}”: ${errorMessage(err)}`)
      return null
    }
  }, [])

  const trash = useCallback(
    async (id: string): Promise<boolean> => {
      const project = projectsRef.current[id]
      if (!project || !window.confirm(`Move “${project.title}” to Trash?`)) return false
      cancelSave(id)
      try {
        await window.shiplog.trash(id)
        const next = { ...projectsRef.current }
        delete next[id]
        projectsRef.current = next
        setProjects(next)
        delete layout.current.positions[id]
        saveLayoutSoon()
        return true
      } catch (err) {
        setError(`Couldn’t move “${project.title}” to Trash: ${errorMessage(err)}`)
        return false
      }
    },
    [cancelSave, saveLayoutSoon],
  )

  const chooseFolder = useCallback(async (): Promise<boolean> => {
    flushAll()
    try {
      const snapshot = await window.shiplog.chooseFolder()
      if (!snapshot) return false
      applySnapshot(snapshot)
      return true
    } catch (err) {
      setError(`Couldn’t open that folder: ${errorMessage(err)}`)
      return false
    }
  }, [applySnapshot, flushAll])

  const openFile = useCallback(
    (id: string) => {
      flushSave(id)
      window.shiplog.openFile(id).catch((err) => setError(`Couldn’t open the file: ${errorMessage(err)}`))
    },
    [flushSave],
  )

  const openFolder = useCallback(() => {
    window.shiplog.openFolder().catch((err) => setError(`Couldn’t open the folder: ${errorMessage(err)}`))
  }, [])

  return {
    dataDir,
    projects,
    loaded,
    error,
    setError,
    layout,
    layoutVersion,
    updateProject,
    saveLayoutSoon,
    create,
    trash,
    chooseFolder,
    openFile,
    openFolder,
  }
}

export type ShipLog = ReturnType<typeof useShipLog>
