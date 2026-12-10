import { describe, expect, it } from 'vitest'
import { tabEdit } from './indent'

/**
 * Runs Tab on text where `«` and `»` mark the selection (or `|` a bare caret) and returns the
 * result in the same notation.
 */
function press(marked: string, outdent = false): string {
  const caret = marked.indexOf('|')
  const start = caret >= 0 ? caret : marked.indexOf('«')
  const end = caret >= 0 ? caret : marked.indexOf('»') - 1
  const text = marked.replace(/[|«»]/g, '')
  const edit = tabEdit(text, start, end, outdent)
  if (!edit) return marked
  const next = text.slice(0, edit.from) + edit.insert + text.slice(edit.to)
  if (edit.selectionStart === edit.selectionEnd) {
    return next.slice(0, edit.selectionStart) + '|' + next.slice(edit.selectionStart)
  }
  return (
    next.slice(0, edit.selectionStart) +
    '«' +
    next.slice(edit.selectionStart, edit.selectionEnd) +
    '»' +
    next.slice(edit.selectionEnd)
  )
}

describe('Tab in the notes', () => {
  it('types a tab in ordinary text', () => {
    expect(press('name|value')).toBe('name\t|value')
    expect(press('|')).toBe('\t|')
    expect(press('one\n|two')).toBe('one\n\t|two')
  })

  it('replaces a selection within one line with a tab', () => {
    expect(press('a «bc» d')).toBe('a \t| d')
  })

  it('indents a whole list or checklist item wherever the caret is', () => {
    expect(press('- [ ] buy sensor|')).toBe('\t- [ ] buy sensor|')
    expect(press('intro\n- it|em\nafter')).toBe('intro\n\t- it|em\nafter')
    expect(press('\t* deeper|')).toBe('\t\t* deeper|')
    expect(press('3. third|')).toBe('\t3. third|')
    expect(press('|- first')).toBe('\t|- first')
  })

  it('does not mistake a dash inside text for a list', () => {
    expect(press('well-known|')).toBe('well-known\t|')
    expect(press('-5 degrees|')).toBe('-5 degrees\t|')
  })

  it('indents every line of a selection across lines and keeps it selected', () => {
    expect(press('a«b\ncd\ne»f\ng')).toBe('\ta«b\n\tcd\n\te»f\ng')
    expect(press('«ab\ncd»')).toBe('«\tab\n\tcd»')
  })

  it('leaves out the line a selection ends at the very start of', () => {
    expect(press('«ab\ncd\n»ef')).toBe('«\tab\n\tcd\n»ef')
  })

  it('handles text that starts with a blank line', () => {
    expect(press('|\nabc')).toBe('\t|\nabc')
    expect(press('|\nabc', true)).toBe('|\nabc')
  })
})

describe('Shift+Tab in the notes', () => {
  it('takes one tab off the start of the line', () => {
    expect(press('\t\t- it|em', true)).toBe('\t- it|em')
    expect(press('\tplain te|xt', true)).toBe('plain te|xt')
  })

  it('takes up to four spaces off when the line is indented with spaces', () => {
    expect(press('      - it|em', true)).toBe('  - it|em')
    expect(press('  - it|em', true)).toBe('- it|em')
  })

  it('does nothing on a line with no indent', () => {
    expect(press('- it|em', true)).toBe('- it|em')
  })

  it('keeps a caret that was inside the indent at the start of the line', () => {
    expect(press('\t|\tx', true)).toBe('|\tx')
    expect(press('  |  x', true)).toBe('|x')
  })

  it('outdents every selected line, including ones with nothing to remove', () => {
    expect(press('\ta«b\ncd\n\t\te»f', true)).toBe('a«b\ncd\n\te»f')
    expect(press('«\tab\n\tcd»', true)).toBe('«ab\ncd»')
  })
})
