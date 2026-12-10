/**
 * Tab and Shift+Tab in the notes, the way a text editor does it:
 *
 * - Tab with the caret in ordinary text types a tab character.
 * - Tab on a list or checklist line ("- ", "* ", "1. ", "- [ ] ") indents the whole item, wherever
 *   the caret is, so nested checklists are one key away.
 * - Tab with a selection across lines indents every one of them.
 * - Shift+Tab takes one level (a tab, or up to four spaces) off the start of each selected line.
 *
 * Indents are written to the file as real tab characters, as Obsidian does.
 */

export interface TextEdit {
  /** The range of the original text to replace... */
  from: number
  to: number
  /** ...and what to put there. */
  insert: string
  /** Where the selection goes afterwards, in the new text. */
  selectionStart: number
  selectionEnd: number
}

const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]/
const ONE_LEVEL = /^(?:\t| {1,4})/

/** What Tab (or Shift+Tab, with `outdent`) does to `text` with this selection. Null means nothing. */
export function tabEdit(text: string, selectionStart: number, selectionEnd: number, outdent: boolean): TextEdit | null {
  const start = Math.min(selectionStart, selectionEnd)
  const end = Math.max(selectionStart, selectionEnd)
  const blockStart = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1
  // A selection that ends at the very start of a line doesn't take that line with it.
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end
  const newline = text.indexOf('\n', last)
  const blockEnd = newline === -1 ? text.length : newline
  const multiline = text.slice(start, end).includes('\n')

  if (!outdent && !multiline && !LIST_ITEM.test(text.slice(blockStart, blockEnd))) {
    return { from: start, to: end, insert: '\t', selectionStart: start + 1, selectionEnd: start + 1 }
  }

  // Indent or outdent every line in the block, noting how much changed at the start of each.
  const changes: { at: number; delta: number }[] = []
  let at = blockStart
  const lines = text
    .slice(blockStart, blockEnd)
    .split('\n')
    .map((line) => {
      const lineStart = at
      at += line.length + 1
      const removed = outdent ? (ONE_LEVEL.exec(line)?.[0].length ?? 0) : 0
      changes.push({ at: lineStart, delta: outdent ? -removed : 1 })
      return outdent ? line.slice(removed) : '\t' + line
    })
  if (changes.every((c) => c.delta === 0)) return null

  const collapsed = start === end
  const move = (pos: number) => {
    let shift = 0
    for (const c of changes) {
      if (c.delta > 0) {
        // A tab added in front of the position pushes it along. At the very start of a line only a
        // bare caret moves past the new tab; a selection keeps the tab inside it.
        if (c.at < pos || (c.at === pos && collapsed)) shift += c.delta
      } else {
        shift -= Math.min(-c.delta, Math.max(0, pos - c.at))
      }
    }
    return pos + shift
  }

  return {
    from: blockStart,
    to: blockEnd,
    insert: lines.join('\n'),
    selectionStart: move(start),
    selectionEnd: move(end),
  }
}

/** Applies Tab or Shift+Tab to a textarea as one step that Ctrl+Z can undo. */
export function applyTab(el: HTMLTextAreaElement, outdent: boolean): void {
  const edit = tabEdit(el.value, el.selectionStart, el.selectionEnd, outdent)
  if (!edit) return
  el.setSelectionRange(edit.from, edit.to)
  // Going through the browser's own editing puts the change on the undo stack and fires the input
  // event React listens to. If that isn't available, fall back to a plain edit.
  const done = edit.insert
    ? document.execCommand('insertText', false, edit.insert)
    : document.execCommand('delete', false)
  if (!done) {
    el.setRangeText(edit.insert, edit.from, edit.to)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  el.setSelectionRange(edit.selectionStart, edit.selectionEnd)
}
