/** Pure formatting behavior: wrap toggles (bold/italic/code), line-prefix
 *  toggles (lists/quotes), headings, and fenced code blocks. */
import { describe, expect, it } from 'vitest'
import type { FormatEdit, FormatSelection } from '../src/client/format.ts'
import {
  toggleBulletListEdit,
  toggleCodeBlockEdit,
  toggleHeadingEdit,
  toggleOrderedListEdit,
  toggleQuoteEdit,
  toggleWrapEdit,
} from '../src/client/format.ts'

/** Apply one edit like the editor would, returning [text, anchor, head]. */
function apply(text: string, sel: FormatSelection, edit: FormatEdit): [string, number, number] {
  return [text.slice(0, edit.from) + edit.insert + text.slice(edit.to), edit.anchor, edit.head]
}

/** Wrap-toggling helper on a marker. */
function wrap(text: string, sel: FormatSelection, marker: string): [string, number, number] {
  return apply(text, sel, toggleWrapEdit(text, sel, marker))
}

describe('toggleWrapEdit bold', () => {
  it('wraps a ranged selection and keeps it selected', () => {
    const [next, anchor, head] = wrap('hello world', { from: 0, to: 5 }, '**')
    expect(next).toBe('**hello** world')
    expect([anchor, head]).toEqual([0, 9])
  })

  it('unwraps a selection hugged by the marker', () => {
    const text = '**hello** world'
    const [next] = wrap(text, { from: 2, to: 7 }, '**')
    expect(next).toBe('hello world')
  })

  it('unwraps a fully selected wrapped span', () => {
    const text = '**hello** world'
    const [next] = wrap(text, { from: 0, to: 9 }, '**')
    expect(next).toBe('hello world')
  })

  it('a caret inside a word wraps the word', () => {
    const [next, anchor, head] = wrap('say hello world', { from: 6, to: 6 }, '**')
    expect(next).toBe('say **hello** world')
    expect([anchor, head]).toEqual([4, 13])
  })

  it('a caret inside a wrapped word unwraps it', () => {
    const text = 'say **hello** world'
    const [next] = wrap(text, { from: 7, to: 7 }, '**')
    expect(next).toBe('say hello world')
  })

  it('a caret in whitespace inserts an empty pair and parks inside', () => {
    const [next, anchor] = wrap('say  world', { from: 4, to: 4 }, '**')
    expect(next).toBe('say **** world')
    expect(anchor).toBe(6)
  })

  it('the italic marker never strips one star of a bold pair', () => {
    const text = '**hello**'
    // Caret inside the bold word toggling `*` must WRAP with a star, not
    // strip half the bold pair.
    const [next] = wrap(text, { from: 4, to: 4 }, '*')
    expect(next).toBe('***hello***')
  })

  it('inline code wraps with backticks', () => {
    const [next] = wrap('call foo now', { from: 5, to: 8 }, '`')
    expect(next).toBe('call `foo` now')
  })

  it('an inverted selection normalizes direction', () => {
    const [next] = wrap('hello world', { from: 5, to: 0 }, '**')
    expect(next).toBe('**hello** world')
  })

  it('unicode words expand at the caret', () => {
    const [next] = wrap('说 你好 吗', { from: 3, to: 3 }, '**')
    expect(next).toBe('说 **你好** 吗')
  })
})

describe('toggleBulletListEdit', () => {
  it('prefixes the caret line', () => {
    const [next] = apply('plain line', { from: 2, to: 2 }, toggleBulletListEdit('plain line', { from: 2, to: 2 }))
    expect(next).toBe('- plain line')
  })

  it('prefixes every line of a ranged selection', () => {
    const text = 'one\ntwo'
    const [next] = apply(text, { from: 0, to: text.length }, toggleBulletListEdit(text, { from: 0, to: text.length }))
    expect(next).toBe('- one\n- two')
  })

  it('a fully bulleted selection unbullets', () => {
    const text = '- one\n- two'
    const [next] = apply(text, { from: 0, to: text.length }, toggleBulletListEdit(text, { from: 0, to: text.length }))
    expect(next).toBe('one\ntwo')
  })

  it('mixed lines gain the bullet rather than losing it', () => {
    const text = '- one\ntwo'
    const [next] = apply(text, { from: 0, to: text.length }, toggleBulletListEdit(text, { from: 0, to: text.length }))
    expect(next).toBe('- one\n- two')
  })

  it('blank lines are skipped but never block the toggle', () => {
    const text = 'one\n\ntwo'
    const [next] = apply(text, { from: 0, to: text.length }, toggleBulletListEdit(text, { from: 0, to: text.length }))
    expect(next).toBe('- one\n\n- two')
  })

  it('keeps the line indentation ahead of the marker', () => {
    const text = '  nested'
    const [next] = apply(text, { from: 3, to: 3 }, toggleBulletListEdit(text, { from: 3, to: 3 }))
    expect(next).toBe('  - nested')
  })
})

describe('toggleOrderedListEdit', () => {
  it('numbers from 1 across the selection', () => {
    const text = 'one\ntwo\nthree'
    const [next] = apply(text, { from: 0, to: text.length }, toggleOrderedListEdit(text, { from: 0, to: text.length }))
    expect(next).toBe('1. one\n2. two\n3. three')
  })

  it('a fully ordered selection unnumbers', () => {
    const text = '1. one\n2. two'
    const [next] = apply(text, { from: 0, to: text.length }, toggleOrderedListEdit(text, { from: 0, to: text.length }))
    expect(next).toBe('one\ntwo')
  })
})

describe('toggleQuoteEdit', () => {
  it('quotes and unquotes the caret line', () => {
    const quoted = apply('plain', { from: 0, to: 0 }, toggleQuoteEdit('plain', { from: 0, to: 0 }))
    expect(quoted[0]).toBe('> plain')
    const unquoted = apply(quoted[0], { from: 0, to: 0 }, toggleQuoteEdit(quoted[0], { from: 0, to: 0 }))
    expect(unquoted[0]).toBe('plain')
  })
})

describe('toggleHeadingEdit', () => {
  it('applies the level to a plain line', () => {
    const [next] = apply('title', { from: 1, to: 1 }, toggleHeadingEdit('title', { from: 1, to: 1 }, 2))
    expect(next).toBe('## title')
  })

  it('converts between levels instead of stacking marks', () => {
    const text = '# title'
    const [next] = apply(text, { from: 3, to: 3 }, toggleHeadingEdit(text, { from: 3, to: 3 }, 3))
    expect(next).toBe('### title')
  })

  it('drops the marks when the line already sits at the level', () => {
    const text = '## title'
    const [next] = apply(text, { from: 4, to: 4 }, toggleHeadingEdit(text, { from: 4, to: 4 }, 2))
    expect(next).toBe('title')
  })
})

describe('toggleCodeBlockEdit', () => {
  it('fences the selected lines with the caret inside', () => {
    const text = 'const x = 1'
    const [next, anchor, head] = apply(text, { from: 0, to: text.length }, toggleCodeBlockEdit(text, { from: 0, to: text.length }))
    expect(next).toBe('```\nconst x = 1\n```')
    expect([anchor, head]).toEqual([4, 4 + 'const x = 1'.length])
  })

  it('unfences a fully selected fence', () => {
    const text = '```\nconst x = 1\n```'
    const [next] = apply(text, { from: 0, to: text.length }, toggleCodeBlockEdit(text, { from: 0, to: text.length }))
    expect(next).toBe('const x = 1')
  })

  it('fences multi-line selections', () => {
    const text = 'a\nb'
    const [next] = apply(text, { from: 0, to: text.length }, toggleCodeBlockEdit(text, { from: 0, to: text.length }))
    expect(next).toBe('```\na\nb\n```')
  })
})
