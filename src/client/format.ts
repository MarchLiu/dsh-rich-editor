/**
 * Pure Markdown inline/block formatting logic for the notebook editor. Same
 * contract as markdown.ts: every function maps (document text, selection)
 * to an explicit edit so the CodeMirror glue and the shortcut commands stay
 * thin adapters and the behavior is fully unit-testable without a DOM.
 */

/** One computed edit: replace [from, to) with insert, then place the selection. */
export interface FormatEdit {
  /** Start offset of the replaced range, in document character coordinates. */
  readonly from: number
  /** End offset of the replaced range, in document character coordinates. */
  readonly to: number
  /** Replacement text. */
  readonly insert: string
  /** Selection anchor after the edit, in the NEW document's coordinates. */
  readonly anchor: number
  /** Selection head after the edit (equals anchor for a caret). */
  readonly head: number
}

/** The selection a formatting operation runs on. */
export interface FormatSelection {
  /** Selection start (inclusive, document character coordinates). */
  readonly from: number
  /** Selection end (exclusive). */
  readonly to: number
}

/** Normalize direction: the CM main selection may be inverted. */
function ordered(selection: FormatSelection): { from: number; to: number } {
  return { from: Math.min(selection.from, selection.to), to: Math.max(selection.from, selection.to) }
}

/** Expand an empty selection to the surrounding word, if any. */
function wordRange(text: string, pos: number): { from: number; to: number } {
  const isWord = (ch: string): boolean => /[\p{L}\p{N}_]/u.test(ch)
  let from = pos
  let to = pos
  while (from > 0 && isWord(text[from - 1] as string)) from -= 1
  while (to < text.length && isWord(text[to] as string)) to += 1
  return { from, to }
}

/**
 * Compute a toggle-wrap edit for inline markers (bold/italic/code). The
 * operation is symmetric: when the effective range is already wrapped in
 * exactly this marker the markers come off, otherwise they go on.
 *
 * Effective-range resolution:
 * - a non-empty selection is the target as-is (markers hugging the
 *   selection just outside it count as a wrap and come off);
 * - a caret expands to the surrounding word, where markers directly
 *   hugging the word count as a wrap;
 * - a caret with no word inserts an empty marker pair and parks inside it.
 *
 * @param text - the whole document.
 * @param selection - the collapsed or ranged selection.
 * @param marker - the exact inline marker (`**`, `*`, `` ` ``).
 * @returns the edit to apply.
 */
export function toggleWrapEdit(text: string, selection: FormatSelection, marker: string): FormatEdit {
  const width = marker.length
  const sel = ordered(selection)
  let from = sel.from
  let to = sel.to
  const collapsed = from === to
  if (collapsed) {
    const word = wordRange(text, from)
    if (word.from !== word.to) {
      from = word.from
      to = word.to
    }
  }
  const inner = text.slice(from, to)
  // Unwrap case A: the effective range is hugged by markers on both sides
  // (`**|word|**` with the word selected). The extension guard keeps `*`
  // from stripping one star of a `**` pair: with `*` as the marker, a wrap
  // only counts when the character beyond each side is not another `*`.
  const hugLeft = from - width >= 0 && text.slice(from - width, from) === marker
  const hugRight = to + width <= text.length && text.slice(to, to + width) === marker
  const extendedLeft = from - width - 1 >= 0 && text[from - width - 1] === marker[0]
  const extendedRight = to + width < text.length && text[to + width] === marker[0]
  if (hugLeft && hugRight && !extendedLeft && !extendedRight) {
    return {
      from: from - width, to: to + width,
      insert: inner,
      anchor: from - width, head: from - width + inner.length,
    }
  }
  // Unwrap case B: the effective range itself includes the markers
  // (`selecting the whole `**word**` span`).
  if (!collapsed && inner.length > width * 2 && inner.startsWith(marker) && inner.endsWith(marker)
    && inner[width] !== marker[0] && inner[inner.length - width - 1] !== marker[0]) {
    const stripped = inner.slice(width, inner.length - width)
    return { from, to, insert: stripped, anchor: from, head: from + stripped.length }
  }
  // Wrap. An empty effective range inserts an empty pair with the caret in
  // the middle so the next keystrokes land inside the markers.
  const insert = `${marker}${inner}${marker}`
  if (inner === '') {
    return { from, to, insert, anchor: from + width, head: from + width }
  }
  return { from, to, insert, anchor: from, head: from + insert.length }
}

/** Line bounds containing `offset`: [start, end) with no newline characters. */
function lineBoundsAt(text: string, offset: number): { start: number; end: number } {
  const start = text.lastIndexOf('\n', Math.max(0, offset - 1)) + 1
  const next = text.indexOf('\n', offset)
  return { start, end: next === -1 ? text.length : next }
}

/** All line bounds intersecting [from, to]; a selection ending exactly on a
 *  line start does not own that next line. */
function lineRange(text: string, from: number, to: number): { start: number; end: number } {
  const first = lineBoundsAt(text, from)
  const probe = to > from && text[to - 1] === '\n' ? to - 1 : to
  const last = lineBoundsAt(text, Math.min(Math.max(from, probe), text.length))
  return { start: first.start, end: last.end }
}

/**
 * Compute a line-prefix toggle edit (lists, quotes). When EVERY non-empty
 * line already carries the target decoration the decoration comes off,
 * otherwise missing lines gain it. Blank lines are left untouched and never
 * block the toggle.
 * @param text - the whole document.
 * @param selection - the collapsed or ranged selection.
 * @param decorate - per-line prefix producer fed a running index of the
 *   lines being newly decorated (ordered lists renumber from 1).
 * @param detect - read a line's existing decoration of this kind, or null.
 * @returns the edit to apply.
 */
export function toggleLinesEdit(
  text: string,
  selection: FormatSelection,
  decorate: (index: number) => string,
  detect: (line: string) => { prefix: string; indent: string } | null,
): FormatEdit {
  const sel = ordered(selection)
  const { start, end } = lineRange(text, sel.from, sel.to)
  const block = text.slice(start, end)
  const lines = block.split('\n')
  const probe = lines.filter(line => line.trim() !== '')
  const decorated = probe.filter(line => detect(line) !== null).length
  const removing = probe.length > 0 && decorated === probe.length
  let ordinal = 0
  const rewritten = lines.map((line) => {
    if (line.trim() === '') return line
    const found = detect(line)
    if (removing) {
      if (found === null) return line
      return line.slice(found.indent.length + found.prefix.length)
    }
    if (found !== null) return line
    const indent = /^\s*/.exec(line)?.[0] ?? ''
    const prefix = decorate(ordinal)
    ordinal += 1
    return indent + prefix + line.slice(indent.length)
  }).join('\n')
  const delta = rewritten.length - block.length
  return {
    from: start, to: end, insert: rewritten,
    anchor: Math.max(start, sel.from),
    head: Math.max(start, sel.to + delta),
  }
}

/** Detect a bulleted-list decoration (`- `, `* `, `+ ` with optional checkbox). */
export function bulletMark(line: string): { prefix: string; indent: string } | null {
  const match = /^(\s*)((?:[-*+])[ \t]+(?:\[[ xX]\][ \t]+)?)/.exec(line)
  return match === null ? null : { indent: match[1] as string, prefix: match[2] as string }
}

/** Detect an ordered-list decoration (`1. ` / `1) `). */
export function orderedMark(line: string): { prefix: string; indent: string } | null {
  const match = /^(\s*)((?:\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/.exec(line)
  return match === null ? null : { indent: match[1] as string, prefix: match[2] as string }
}

/** Detect a blockquote decoration (`> `). */
export function quoteMark(line: string): { prefix: string; indent: string } | null {
  const match = /^(\s*)(>[ \t]?)/.exec(line)
  return match === null ? null : { indent: match[1] as string, prefix: match[2] as string }
}

/** Toggle a bulleted (`- `) list over the selected lines. */
export function toggleBulletListEdit(text: string, selection: FormatSelection): FormatEdit {
  return toggleLinesEdit(text, selection, () => '- ', bulletMark)
}

/** Toggle an ordered (`1. `) list over the selected lines, numbering from 1. */
export function toggleOrderedListEdit(text: string, selection: FormatSelection): FormatEdit {
  return toggleLinesEdit(text, selection, index => `${index + 1}. `, orderedMark)
}

/** Toggle a blockquote (`> `) over the selected lines. */
export function toggleQuoteEdit(text: string, selection: FormatSelection): FormatEdit {
  return toggleLinesEdit(text, selection, () => '> ', quoteMark)
}

/**
 * Toggle one ATX heading level (1–3) over the selected lines. Lines already
 * at exactly this level drop their heading marks entirely; lines at other
 * levels (or plain) are rewritten to this level, so the chord also converts
 * between depths. Blank lines are skipped.
 * @param text - the whole document.
 * @param selection - the collapsed or ranged selection.
 * @param level - the ATX depth to apply, 1 through 3.
 * @returns the edit to apply.
 */
export function toggleHeadingEdit(text: string, selection: FormatSelection, level: 1 | 2 | 3): FormatEdit {
  const mark = `${'#'.repeat(level)} `
  const sel = ordered(selection)
  const { start, end } = lineRange(text, sel.from, sel.to)
  const block = text.slice(start, end)
  const lines = block.split('\n')
  const probe = lines.filter(line => line.trim() !== '')
  const exact = new RegExp(`^\\s{0,3}${'#'.repeat(level)}[ \\t]+`)
  const atExact = probe.filter(line => exact.test(line)).length
  const removing = probe.length > 0 && atExact === probe.length
  const rewritten = lines.map((line) => {
    if (line.trim() === '') return line
    const heading = /^(\s{0,3})(#{1,6}[ \t]+)?/.exec(line)
    const indent = heading?.[1] ?? ''
    const marks = heading?.[2] ?? ''
    if (removing) return indent + line.slice(indent.length + marks.length)
    return indent + mark + line.slice(indent.length + marks.length)
  }).join('\n')
  const delta = rewritten.length - block.length
  return {
    from: start, to: end, insert: rewritten,
    anchor: Math.max(start, sel.from),
    head: Math.max(start, sel.to + delta),
  }
}

/**
 * Toggle a fenced code block over the selection. When the selected lines
 * already form a fence (first and last non-empty lines are ``` rows) the
 * fence comes off; otherwise the selection becomes the body of a new fence.
 * @param text - the whole document.
 * @param selection - the collapsed or ranged selection.
 * @returns the edit to apply.
 */
export function toggleCodeBlockEdit(text: string, selection: FormatSelection): FormatEdit {
  const sel = ordered(selection)
  const { start, end } = lineRange(text, sel.from, sel.to)
  const block = text.slice(start, end)
  const lines = block.split('\n')
  // The opening fence must be the block's first line and the closing fence
  // its last (blank padding inside the fence body would otherwise unfence
  // half a document).
  const opensAtZero = lines.length >= 2 && lines[0]?.trimStart().startsWith('```') === true
  const closesAtEnd = lines.length >= 2 && lines[lines.length - 1]?.trimStart().startsWith('```') === true
  if (opensAtZero && closesAtEnd) {
    const body = lines.slice(1, -1).join('\n')
    return {
      from: start, to: end, insert: body,
      anchor: start, head: start + body.length,
    }
  }
  const insert = `\`\`\`\n${block}\n\`\`\``
  return {
    from: start, to: end, insert,
    anchor: start + 4, head: start + 4 + block.length,
  }
}
