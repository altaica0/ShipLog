import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  normalizeStage,
  normalizeStatus,
  parseProject,
  sanitizeProject,
  serializeProject,
  slugify,
  uniqueId,
} from './format'
import type { ProjectFields } from './types'

const sample: ProjectFields = {
  title: 'Backyard Weather Station',
  stage: 'building',
  status: 'blocked',
  next: 'swap the humidity sensor',
  notes: '2026-11-28  first sensor test\n\n## Ideas\n- [ ] add a rain gauge',
}

describe('project file format', () => {
  it('writes a clean markdown file', () => {
    expect(serializeProject(sample)).toBe(
      [
        '# Backyard Weather Station',
        'stage: building',
        'status: blocked',
        'next: swap the humidity sensor',
        '',
        '2026-11-28  first sensor test',
        '',
        '## Ideas',
        '- [ ] add a rain gauge',
        '',
      ].join('\n'),
    )
  })

  it('round-trips through parse without touching markdown headings or checklists in notes', () => {
    expect(parseProject(serializeProject(sample), 'backyard-weather-station')).toEqual(sample)
  })

  it('round-trips with CRLF and a BOM (Notepad)', () => {
    const text = '\uFEFF' + serializeProject(sample, '\r\n')
    expect(text).toContain('\r\n')
    expect(parseProject(text, 'backyard-weather-station')).toEqual(sample)
  })

  it('keeps an empty next line so it shows up in text editors', () => {
    const text = serializeProject({ ...sample, next: '', notes: '' })
    expect(text).toBe('# Backyard Weather Station\nstage: building\nstatus: blocked\nnext:\n')
  })

  it('is forgiving about hand-written files and legacy header synonyms', () => {
    const p = parseProject(
      ['', '# My Thing', '', 'Stage: Prototype', 'State: stalled - waiting on parts', 'notes start: here', 'more'].join(
        '\r\n',
      ),
      'my-thing',
    )
    expect(p).toEqual({
      title: 'My Thing',
      stage: 'building',
      status: 'blocked',
      next: '',
      notes: 'notes start: here\nmore',
    })
  })

  it('falls back to the file name and safe defaults', () => {
    expect(parseProject('just some notes', 'trail-guide')).toEqual({
      title: 'Trail guide',
      stage: 'idea',
      status: 'paused',
      next: '',
      notes: 'just some notes',
    })
  })

  it('does not treat a repeated header key as header', () => {
    const p = parseProject('# A\nnext: one\nnext: two', 'a')
    expect(p.next).toBe('one')
    expect(p.notes).toBe('next: two')
  })

  it('flattens multi-line single-line fields when writing', () => {
    const text = serializeProject({ ...sample, title: 'Two\nlines', next: 'a\r\nb' })
    expect(text.split('\n').slice(0, 4)).toEqual(['# Two lines', 'stage: building', 'status: blocked', 'next: a b'])
  })
})

describe('stage and status normalization', () => {
  it.each([
    ['idea', 'idea'],
    ['exploring', 'idea'],
    ['proving', 'building'],
    ['prototype', 'building'],
    ['in progress', 'building'],
    ['shipped', 'shipped'],
    ['done', 'shipped'],
    ['', 'idea'],
  ] as const)('stage %j → %j', (raw, expected) => {
    expect(normalizeStage(raw)).toBe(expected)
  })

  it.each([
    ['active', 'active'],
    ['working', 'active'],
    ['paused', 'paused'],
    ['simmering', 'paused'],
    ['on hold', 'paused'],
    ['frozen - deep back burner', 'paused'],
    ['blocked - waiting on parts', 'blocked'],
    ['stalled: sensor drift', 'blocked'],
    ['dropped', 'dropped'],
    ['', 'paused'],
  ] as const)('status %j → %j', (raw, expected) => {
    expect(normalizeStatus(raw)).toBe(expected)
  })
})

describe('sanitizeProject', () => {
  it('fills defaults for missing or invalid fields', () => {
    expect(sanitizeProject({ id: 'test', stage: 'nope', status: 'weird', title: 'Hi' })).toEqual({
      id: 'test',
      title: 'Hi',
      stage: 'idea',
      status: 'paused',
      next: '',
      notes: '',
      touchedAt: 0,
    })
  })
})

describe('ids', () => {
  it('slugifies titles into file-safe names', () => {
    expect(slugify('Solar-Powered Weather Station!')).toBe('solar-powered-weather-station')
    expect(slugify('花火 Festival')).toBe('花火-festival')
    expect(slugify('???')).toBe('project')
    expect(slugify('CON')).toBe('con-project')
  })

  it('makes ids unique, ignoring case', () => {
    expect(uniqueId('Trail Guide', new Set(['trail-guide', 'trail-guide-2']))).toBe('trail-guide-3')
  })
})

describe('the sample board used by the end-to-end tests', () => {
  const dir = fileURLToPath(new URL('../../e2e/fixture/', import.meta.url))
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    it(`${file} is written exactly the way the app writes it`, () => {
      const text = readFileSync(dir + file, 'utf8').replace(/\r\n/g, '\n')
      expect(serializeProject(parseProject(text, file.slice(0, -3)))).toBe(text)
    })
  }
})
