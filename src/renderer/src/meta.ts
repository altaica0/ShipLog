import type { Project, Stage, Status } from '../../shared/types'

export const STAGE_LABEL: Record<Stage, string> = {
  idea: 'Idea',
  building: 'Building',
  shipped: 'Shipped',
}

export const STAGE_HINT: Record<Stage, string> = {
  idea: 'Not built yet: a buoy marks the spot',
  building: 'In progress: a sloop in bare timber',
  shipped: 'Released: a full ship in your fleet',
}

export const STATUS_META: Record<Status, { label: string; color: string; hint: string }> = {
  active: { label: 'Active', color: '#46ac62', hint: 'Working on it now' },
  paused: { label: 'Paused', color: '#98a4aa', hint: 'Not working on it right now' },
  blocked: { label: 'Blocked', color: '#d2483c', hint: 'Stuck on something' },
  dropped: { label: 'Dropped', color: '#6e7e80', hint: 'No longer pursuing' },
}

export const SHIPPED_COLOR = '#f4c648'

const DAY = 24 * 60 * 60 * 1000

export function timeAgo(ms: number, now: number): string {
  if (!ms) return 'never'
  const elapsed = Math.max(0, now - ms)
  if (elapsed < DAY) return 'today'
  const days = Math.floor(elapsed / DAY)
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  if (days < 548) return `${Math.floor(days / 30)} months ago`
  return `${Math.floor(days / 365)} years ago`
}

/** An active or blocked unshipped project that hasn't been edited in a month. */
export function isStale(p: Pick<Project, 'status' | 'stage' | 'touchedAt'>, now: number): boolean {
  return (p.status === 'active' || p.status === 'blocked') && p.stage !== 'shipped' && now - p.touchedAt > 30 * DAY
}
