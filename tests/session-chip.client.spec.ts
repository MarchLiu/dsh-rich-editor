// @vitest-environment jsdom
/** Session-reference chips: mention recognition, live doc tracking, and the
 * display-only contract (raw Markdown survives in the DOM and on copy). */
import { describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { backspaceAtChip, collectSessionChips, sessionChipExtension, sessionChipPlugin } from '../src/client/session-chip.ts'
import { createMarkdownEditor } from '../src/client/editor.ts'
import { encodeSessionReferenceUri } from '../src/client/session-drop.ts'

/** A canonical mention through the drop path's own encoder. */
function mention(label: string, sessionId = 'sess-1'): string {
  return `@[${label}](${encodeSessionReferenceUri(sessionId)})`
}

/** Every decoration range of one class currently in the view. */
function markRanges(view: EditorView, className: string): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = []
  const plugin = view.plugin(sessionChipPlugin) as unknown as {
    decorations: { between: (from: number, to: number, fn: (from: number, to: number, value: { class?: string; spec?: { class?: string } }) => void) => void }
  } | null
  if (plugin === null) return ranges
  plugin.decorations.between(0, view.state.doc.length, (from, to, value) => {
    if ((value.spec?.class ?? value.class) === className) ranges.push({ from, to })
  })
  return ranges
}

/** Mount a bare view with just the chip extension. */
function mount(doc: string): { view: EditorView; host: HTMLElement } {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const view = new EditorView({
    parent: host,
    state: EditorState.create({ doc, extensions: [sessionChipExtension()] }),
  })
  return { view, host }
}

describe('collectSessionChips', () => {
  it('matches a canonical mention with the drop-path encoding', () => {
    const text = `前面 ${mention('查看GitHub上jisp待办事项')} 后面`
    const chips = collectSessionChips(text)
    expect(chips).toHaveLength(1)
    expect(chips[0].from).toBe(3)
    expect(chips[0].to).toBe(text.length - 3)
    expect(text.slice(chips[0].from, chips[0].to)).toBe(mention('查看GitHub上jisp待办事项'))
    expect(chips[0].uriFrom).toBe(chips[0].to - `](${encodeSessionReferenceUri('sess-1')})`.length)
  })

  it('honors the grammar label escaping (\\] and \\\\)', () => {
    const text = `@[a\\]b\\\\c](${encodeSessionReferenceUri('s')})尾`
    const chips = collectSessionChips(text)
    expect(chips).toHaveLength(1)
    expect(text.slice(chips[0].from, chips[0].to)).toBe(text.slice(0, text.length - 1))
  })

  it('matches several mentions with document offsets and no overlap', () => {
    const text = `${mention('a')} 中 ${mention('b', 's2')} 末`
    const chips = collectSessionChips(text)
    expect(chips).toHaveLength(2)
    expect(chips[0].to).toBeLessThanOrEqual(chips[1].from)
    expect(text.slice(chips[0].from, chips[0].to)).toBe(mention('a'))
    expect(text.slice(chips[1].from, chips[1].to)).toBe(mention('b', 's2'))
  })

  it('rejects incomplete or malformed syntax', () => {
    const invalid = [
      '@正在输入还没有闭合', // typing in progress, no closing
      '@[label]', // no URI part yet
      `@[label](${encodeSessionReferenceUri('s')}`, // missing close paren
      '@[label](dsh-session:!!bad!)', // non-base64url payload
      '@[label](https://example.com)', // wrong scheme
      '@[](dsh-session:abc)', // empty label
    ]
    for (const text of invalid) expect(collectSessionChips(text)).toHaveLength(0)
  })

  it('never matches across a line break', () => {
    const text = `@[label\n](${encodeSessionReferenceUri('s')})`
    expect(collectSessionChips(text)).toHaveLength(0)
  })
})

describe('sessionChipPlugin', () => {
  it('decorates the mention and keeps the raw text in the DOM', () => {
    const text = `前 ${mention('标题')} 后`
    const { view, host } = mount(text)
    const chips = markRanges(view, 'cm-session-chip')
    expect(chips).toHaveLength(1)
    expect(chips[0]).toEqual({ from: 2, to: 2 + mention('标题').length })
    expect(markRanges(view, 'cm-session-chip-uri')).toHaveLength(1)
    // Raw markdown survives in the DOM (marks are display-only).
    expect(host.textContent).toContain(text)
    view.destroy()
    host.remove()
  })

  it('follows doc changes live', () => {
    const { view } = mount('无引用')
    expect(markRanges(view, 'cm-session-chip')).toHaveLength(0)
    const m = mention('标题')
    view.dispatch({ changes: { from: 0, insert: m } })
    expect(markRanges(view, 'cm-session-chip')).toEqual([{ from: 0, to: m.length }])
    // Breaking the mention (removing the URI head) undecorates immediately.
    view.dispatch({ changes: { from: 0, to: 3, insert: '' } })
    expect(markRanges(view, 'cm-session-chip')).toHaveLength(0)
    view.destroy()
  })

  it('does not decorate a mention being typed', () => {
    const { view } = mount('')
    view.dispatch({ changes: { from: 0, insert: '@[label](dsh-session:abc' } })
    expect(markRanges(view, 'cm-session-chip')).toHaveLength(0)
    // Completing it lights the chip up in the same session.
    view.dispatch({ changes: { from: view.state.doc.length, insert: ')' } })
    expect(markRanges(view, 'cm-session-chip')).toHaveLength(1)
    view.destroy()
  })

  it('decorates two mentions on separate lines', () => {
    const text = `${mention('a')}\n${mention('b', 's2')}`
    const { view } = mount(text)
    const chips = markRanges(view, 'cm-session-chip')
    expect(chips).toHaveLength(2)
    view.destroy()
  })
})

describe('editor integration', () => {
  it('the mounted notebook styles mentions without changing the reported text', () => {
    const text = `草稿 ${mention('引用标题')} 结束`
    const host = document.createElement('div')
    document.body.appendChild(host)
    const onChange = vi.fn()
    const editor = createMarkdownEditor(host, {
      initial: text,
      placeholder: 'p',
      ariaLabel: 'e',
      onChange,
      onSubmit: vi.fn(),
    })
    const dom = host.querySelector('.cm-editor')
    expect(dom?.querySelectorAll('.cm-session-chip')).toHaveLength(1)
    expect(dom?.querySelectorAll('.cm-session-chip-uri')).toHaveLength(1)
    expect(host.textContent).toContain(text)
    // The document round-trips unchanged: dispatching a plain edit reports
    // the full raw markdown, mention included.
    editor.setText(text)
    expect(onChange).toHaveBeenCalledWith(text)
    editor.destroy()
    host.remove()
  })
})

describe('compact chip while the caret is inside', () => {
  function withCaret(text: string, pos: number): { view: EditorView; host: HTMLElement } {
    const mounted = mount(text)
    mounted.view.dispatch({ selection: { anchor: pos } })
    return mounted
  }

  it('replaces the raw mention with an @label widget', () => {
    const text = `前 ${mention('标题')} 后`
    const caret = 2 + mention('标题').length // end of the mention
    const { view, host } = withCaret(text, caret)
    const chips = collectSessionChips(text)
    const plugin = view.plugin(sessionChipPlugin) as unknown as { decorations: { between: (a: number, b: number, fn: (f: number, t: number, v: { spec?: { widget?: unknown } }) => void) => void } } | null
    expect(plugin).not.toBeNull()
    const widgets: Array<{ from: number; to: number }> = []
    plugin!.decorations.between(0, view.state.doc.length, (from, to, value) => {
      if (value.spec?.widget !== undefined) widgets.push({ from, to })
    })
    expect(widgets).toEqual([{ from: chips[0].from, to: chips[0].to }])
    // The chip face shows just the label; the raw text lives in the document.
    expect(host.textContent).toContain('@标题')
    expect(host.textContent).not.toContain(encodeSessionReferenceUri('sess-1'))
    expect(view.state.doc.toString()).toBe(text) // document untouched
    view.destroy()
  })

  it('restores the faded-URI mark once the caret leaves', () => {
    const text = mention('标题')
    const { view } = withCaret(text, 0) // caret before the mention
    expect(markRanges(view, 'cm-session-chip-uri')).toHaveLength(1)
    view.dispatch({ selection: { anchor: text.length } }) // head at the end → inside
    expect(markRanges(view, 'cm-session-chip-uri')).toHaveLength(0)
    view.dispatch({ selection: { anchor: 0 } })
    expect(markRanges(view, 'cm-session-chip-uri')).toHaveLength(1)
    view.destroy()
  })

  it('a selection over the mention keeps the visible (faded) form', () => {
    const text = mention('标题')
    const { view } = mount(text)
    view.dispatch({ selection: { anchor: 0, head: text.length } })
    expect(markRanges(view, 'cm-session-chip-uri')).toHaveLength(1)
    view.destroy()
  })

  it('the mention span is atomic: cursor motion never parks inside it', () => {
    const text = mention('标题')
    const { view } = withCaret(text, text.length)
    // Facet contract: the URI/mention span is registered as atomic.
    const atomics: Array<{ from: number; to: number }> = []
    for (const provider of view.state.facet(EditorView.atomicRanges)) {
      const set = provider(view)
      if (set === null) continue
      set.between(0, view.state.doc.length, (from, to) => { atomics.push({ from, to }) })
    }
    expect(atomics).toContainEqual({ from: 0, to: text.length })
    // Cursor-left from the chip end jumps to the chip start, not into it.
    view.dispatch({ selection: { anchor: text.length } })
    const { cursorCharLeft } = await0()
    expect(cursorCharLeft(view)).toBe(true)
    expect(view.state.selection.main.head).toBe(0)
    view.destroy()
  })

  it('backspace from the chip end removes the whole mention', () => {
    const text = `${mention('标题')} 后续`
    const { view } = withCaret(text, mention('标题').length)
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))
    expect(view.state.doc.toString()).toBe(' 后续')
    expect(view.state.selection.main.head).toBe(0)
    view.destroy()
  })

  it('backspace inside the label keeps stock character deletion', () => {
    const text = `${mention('标题')} 后续`
    const { view } = withCaret(text, 3) // inside the label
    // Inside the label the chip handler declines; stock deletion applies
    // (asserted on the handler: the mounted view here has no default keymap).
    expect(backspaceAtChip(view)).toBe(false)
    expect(view.state.doc.length).toBe(text.length)
    view.destroy()
  })
})

describe('chip click-through', () => {
  function clickAt(target: Element, mods: MouseEventInit = {}): void {
    // jsdom selections lack getClientRects, which CodeMirror's built-in
    // (fall-through) mousedown handler touches; stub it for the dispatch.
    const stub = (): DOMRectList => ({ length: 0, item: () => null } as unknown as DOMRectList)
    const proto = Range.prototype as unknown as { getClientRects?: () => DOMRectList }
    const original = proto.getClientRects
    proto.getClientRects = stub
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ...mods })
    Object.defineProperty(event, 'target', { value: target })
    target.dispatchEvent(event)
    if (original !== undefined) proto.getClientRects = original
  }

  it('a plain click activates the referenced session', () => {
    const text = `前 ${mention('标题')} 后`
    const host = document.createElement('div')
    document.body.appendChild(host)
    const activate = vi.fn((id: string) => { expect(id).toBe('sess-1'); return true })
    const view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: text, extensions: [sessionChipExtension({ activate })] }),
    })
    const chipEl = host.querySelector('.cm-session-chip')!
    clickAt(chipEl)
    expect(activate).toHaveBeenCalledTimes(1)
    view.destroy()
    host.remove()
  })

  it('a modified click keeps the stock caret placement', () => {
    const text = mention('标题')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const activate = vi.fn(() => true)
    const view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: text, extensions: [sessionChipExtension({ activate })] }),
    })
    const chipEl = host.querySelector('.cm-session-chip')!
    clickAt(chipEl, { shiftKey: true })
    clickAt(chipEl, { metaKey: true })
    expect(activate).not.toHaveBeenCalled()
    view.destroy()
    host.remove()
  })

  it('a refused navigation degrades to caret placement', () => {
    const text = mention('标题')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: text, extensions: [sessionChipExtension({ activate: () => false })] }),
    })
    const chipEl = host.querySelector('.cm-session-chip')!
    clickAt(chipEl) // Reaches the handler; the refusal degrades silently.
    // No assertion on the chip beyond no-throw: navigation refused, caret
    // placement stays with CodeMirror's own handlers.
    view.destroy()
    host.remove()
  })

  it('clicks outside any chip never reach the activation', () => {
    const text = `普通文字 ${mention('标题')}`
    const host = document.createElement('div')
    document.body.appendChild(host)
    const activate = vi.fn(() => true)
    const view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: text, extensions: [sessionChipExtension({ activate })] }),
    })
    // A click resolved before the chip (posAtDOM on the editor content start).
    const lineEl = host.querySelector('.cm-line')!
    clickAt(lineEl)
    expect(activate).not.toHaveBeenCalled()
    view.destroy()
    host.remove()
  })
})

// Imported lazily to keep the import list of the legacy sections untouched.
function await0(): { cursorCharLeft: (view: EditorView) => boolean } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return { cursorCharLeft: (view) => cursorCharLeftCmd(view) }
}
import { cursorCharLeft as cursorCharLeftCmd } from '@codemirror/commands'
