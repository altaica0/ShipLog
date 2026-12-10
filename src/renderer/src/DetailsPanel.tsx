import type { CSSProperties } from 'react'
import { STAGES, STATUSES } from '../../shared/types'
import type { Project } from '../../shared/types'
import { applyTab } from './indent'
import { isStale, STAGE_HINT, STAGE_LABEL, STATUS_META, timeAgo } from './meta'
import PixelIcon, { CLOSE_ICON } from './PixelIcon'
import VesselIcon from './VesselIcon'

interface Props {
  project: Project
  now: number
  onChange: (project: Project) => void
  onClose: () => void
  onTrash: () => void
  onOpenFile: () => void
}

export default function DetailsPanel({ project, now, onChange, onClose, onTrash, onOpenFile }: Props) {
  const set = <K extends keyof Project>(key: K, value: Project[K]) => onChange({ ...project, [key]: value })
  const stale = isStale(project, now)

  return (
    <aside className="details hud-panel" aria-label={`Details for ${project.title}`} onPointerDown={(e) => e.stopPropagation()}>
      {/* The project's own vessel, as it looks on the sea right now. */}
      <div className="details-banner">
        <VesselIcon id={project.id} stage={project.stage} status={project.status} width={192} height={48} sea />
        <button className="icon-btn" onClick={onClose} title="Close (Esc)" aria-label="Close">
          <PixelIcon rows={CLOSE_ICON} colors={{ k: 'currentColor' }} />
        </button>
      </div>

      <input
        className="details-title"
        value={project.title}
        onChange={(e) => set('title', e.target.value)}
        placeholder="Project name"
        aria-label="Title"
      />
      <div className="details-meta">
        {stale && <span className="stale-label">stale</span>}
        <span>updated {timeAgo(project.touchedAt, now)}</span>
      </div>

      <div className="details-body">
        <section>
          <h3>Stage</h3>
          <div className="seg stage-seg">
            {STAGES.map((s) => (
              <button key={s} className={s === project.stage ? 'on' : undefined} title={STAGE_HINT[s]} onClick={() => set('stage', s)}>
                <VesselIcon id={project.id} stage={s} status="active" width={58} height={44} />
                <span>{STAGE_LABEL[s]}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>Status</h3>
          <div className="seg status-seg">
            {STATUSES.map((s) => (
              <button
                key={s}
                className={s === project.status ? 'on' : undefined}
                title={STATUS_META[s].hint}
                onClick={() => set('status', s)}
              >
                <i className="pip" style={{ '--c': STATUS_META[s].color } as CSSProperties} />
                {STATUS_META[s].label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>Next step</h3>
          <input
            value={project.next}
            onChange={(e) => set('next', e.target.value)}
            placeholder="The next concrete step"
            aria-label="Next step"
          />
        </section>

        <section className="notes-section">
          <h3>Notes</h3>
          <textarea
            value={project.notes}
            onChange={(e) => set('notes', e.target.value)}
            onKeyDown={(e) => {
              // Tab indents here instead of moving focus on; Esc still closes the panel.
              if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              applyTab(e.currentTarget, e.shiftKey)
            }}
            placeholder={'Notes, checklists, links, log…\n\n- [ ] first step'}
            spellCheck
            aria-label="Notes"
          />
        </section>
      </div>

      <footer className="details-foot">
        <button className="text-btn" onClick={onOpenFile} title="Open this project's text file">
          {project.id}.md
        </button>
        <button className="danger-btn" onClick={onTrash}>
          Move to Trash
        </button>
      </footer>
    </aside>
  )
}
