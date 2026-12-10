/**
 * Plain-text project file format:
 *
 *   # Backyard Weather Station
 *   stage: building
 *   status: active
 *   next: swap the humidity sensor
 *
 *   Free-form markdown notes. Headings, checklists, and code blocks stay untouched.
 *
 * Only known header keys are read at the top of the file, so lines like
 * "note: something" inside the body are never swallowed.
 */
import { STAGES, STATUSES } from './types'
import type { Project, ProjectFields, Stage, Status } from './types'

const STAGE_ALIASES: Record<string, Stage> = {
  concept: 'idea',
  planned: 'idea',
  plan: 'idea',
  exploring: 'idea',
  research: 'idea',
  build: 'building',
  wip: 'building',
  prototype: 'building',
  prototyping: 'building',
  proving: 'building',
  'in-progress': 'building',
  ship: 'shipped',
  launched: 'shipped',
  released: 'shipped',
  live: 'shipped',
  done: 'shipped',
  finished: 'shipped',
  complete: 'shipped',
  completed: 'shipped',
  growing: 'shipped',
}

const STATUS_ALIASES: Record<string, Status> = {
  working: 'active',
  doing: 'active',
  'in-progress': 'active',
  pause: 'paused',
  idle: 'paused',
  planned: 'paused',
  parked: 'paused',
  shelved: 'paused',
  'on-hold': 'paused',
  frozen: 'paused',
  simmering: 'paused',
  later: 'paused',
  someday: 'paused',
  stuck: 'blocked',
  stalled: 'blocked',
  waiting: 'blocked',
  abandoned: 'dropped',
  killed: 'dropped',
  cancelled: 'dropped',
  canceled: 'dropped',
}

export function isStage(value: unknown): value is Stage {
  return typeof value === 'string' && (STAGES as readonly string[]).includes(value)
}

export function isStatus(value: unknown): value is Status {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value)
}

function leadingToken<T extends string>(raw: string | undefined, lookup: (word: string) => T | undefined): T | undefined {
  const text = (raw ?? '').trim()
  if (!text) return undefined
  const two = /^([A-Za-z]+)[ \t]+([A-Za-z]+)/.exec(text)
  if (two) {
    const pair = lookup(`${two[1]}-${two[2]}`.toLowerCase())
    if (pair) return pair
  }
  const one = /^([A-Za-z][\w-]*)/.exec(text)
  return one ? lookup(one[1].toLowerCase()) : undefined
}

export function normalizeStage(raw: string | undefined): Stage {
  return leadingToken(raw, (w) => (isStage(w) ? w : STAGE_ALIASES[w])) ?? 'idea'
}

export function normalizeStatus(raw: string | undefined): Status {
  return leadingToken(raw, (w) => (isStatus(w) ? w : STATUS_ALIASES[w])) ?? 'paused'
}

const oneLine = (s: string) => s.replace(/\s*[\r\n]+\s*/g, ' ').trim()

export function titleFromId(id: string): string {
  const spaced = id.replace(/[-_]+/g, ' ').trim()
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : 'Untitled'
}

function skipBlank(lines: string[], i: number): number {
  while (i < lines.length && lines[i].trim() === '') i++
  return i
}

const HEADER_KEY_MAP: Record<string, 'stage' | 'status' | 'next'> = {
  stage: 'stage',
  status: 'status',
  state: 'status',
  next: 'next',
}

function readHeader(lines: string[], start: number): { fields: Partial<Record<'stage' | 'status' | 'next', string>>; end: number } {
  const fields: Partial<Record<'stage' | 'status' | 'next', string>> = {}
  let i = start
  for (; i < lines.length; i++) {
    const kv = /^\s*([A-Za-z]+)\s*:(.*)$/.exec(lines[i])
    if (!kv) break
    const key = HEADER_KEY_MAP[kv[1].toLowerCase()]
    if (!key || key in fields) break
    fields[key] = kv[2].trim()
  }
  return { fields, end: i }
}

function trimNotes(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '')
}

export function parseProject(text: string, id: string): ProjectFields {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  let i = skipBlank(lines, 0)

  let title = ''
  const heading = /^#\s+(.+?)\s*$/.exec(lines[i] ?? '')
  if (heading) {
    title = heading[1]
    i = skipBlank(lines, i + 1)
  }

  const header = readHeader(lines, i)
  return {
    title: title || titleFromId(id),
    stage: normalizeStage(header.fields.stage),
    status: normalizeStatus(header.fields.status),
    next: header.fields.next ?? '',
    notes: trimNotes(lines.slice(header.end).join('\n')),
  }
}

export function serializeProject(p: ProjectFields, eol = '\n'): string {
  const field = (key: string, value: string) => `${key}:${value ? ` ${value}` : ''}`
  const header = [
    `# ${oneLine(p.title) || 'Untitled'}`,
    field('stage', p.stage),
    field('status', p.status),
    field('next', oneLine(p.next)),
  ].join('\n')

  const notes = trimNotes(p.notes)
  const out = notes ? `${header}\n\n${notes}\n` : `${header}\n`
  return eol === '\n' ? out : out.replace(/\n/g, eol)
}

// ---- ids -------------------------------------------------------------------------

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/

/** A file-name-safe id from a title. Keeps non-Latin letters (e.g. Japanese titles). */
export function slugify(title: string, fallback = 'project'): string {
  const slug = title
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
  if (!slug) return fallback
  return WINDOWS_RESERVED.test(slug) ? `${slug}-${fallback}` : slug
}

/** `taken` must hold lower-cased ids (Windows file names are case-insensitive). */
export function uniqueId(title: string, taken: Set<string>): string {
  const base = slugify(title)
  let id = base
  for (let n = 2; taken.has(id.toLowerCase()); n++) id = `${base}-${n}`
  return id
}

// ---- IPC validation ----------------------------------------------------------------

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Validates a project object coming over IPC. */
export function sanitizeProject(input: unknown): Project {
  const x = (input ?? {}) as Record<string, unknown>
  return {
    id: str(x.id),
    title: str(x.title),
    stage: isStage(x.stage) ? x.stage : 'idea',
    status: isStatus(x.status) ? x.status : 'paused',
    next: str(x.next),
    notes: str(x.notes),
    touchedAt: typeof x.touchedAt === 'number' ? x.touchedAt : 0,
  }
}
