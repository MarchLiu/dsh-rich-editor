// @vitest-environment jsdom
/** Session drag & drop: a session-row drop splices the canonical `@[label](dsh-session:…)`
 *  mention — the exact text the `@` menu inserts — at the drop point, while file and
 *  plain-text drags keep CodeMirror's stock behavior. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { createMarkdownEditor } from '../src/client/editor.ts'
import {
  SESSION_DRAG_TYPE,
  decodeSessionReferenceUri,
  encodeSessionReferenceUri,
  formatSessionReferenceMention,
  isSessionDrag,
} from '../src/client/session-drop.ts'

/** The mounted view behind a host. */
function viewOf(host: HTMLElement): EditorView {
  const dom = host.querySelector('.cm-editor')
  if (!(dom instanceof HTMLElement)) throw new Error('editor dom not found')
  const view = EditorView.findFromDOM(dom)
  if (view === null) throw new Error('editor view not found')
  return view
}

// jsdom's Range lacks the geometry methods CodeMirror's measurement reads;
// stub them so view.focus()/measure paths stay quiet.
if (typeof Range.prototype.getClientRects !== 'function') {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0)
}

/** A minimal DataTransfer stand-in (jsdom has no constructible DataTransfer). */
function fakeDataTransfer(data: Record<string, string>): DataTransfer {
  return {
    types: Object.keys(data),
    getData: (type: string) => data[type] ?? '',
  } as unknown as DataTransfer
}

/** Dispatch a DOM drop (or dragover) with the given payload at the content element. */
function dispatchDrag(type: 'drop' | 'dragover', content: HTMLElement, data: Record<string, string>): boolean {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: fakeDataTransfer(data) })
  Object.defineProperty(event, 'clientX', { value: 0 })
  Object.defineProperty(event, 'clientY', { value: 0 })
  return content.dispatchEvent(event)
}

function mount(initial = '') {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const options = {
    initial,
    placeholder: '写点什么',
    ariaLabel: '笔记本编辑器',
    sessionRefLabel: '会话引用',
    onChange: vi.fn(),
    onSubmit: vi.fn(),
  }
  const editor = createMarkdownEditor(host, options)
  return { host, editor, options, content: host.querySelector<HTMLElement>('.cm-content') as HTMLElement }
}

describe('session reference encoding', () => {
  it('encodes the canonical dsh-session URI: base64url of the JSON id', () => {
    // Grammar reference vector: the same JSON-stringify → base64url chain.
    expect(encodeSessionReferenceUri('abc')).toBe(
      `dsh-session:${Buffer.from(JSON.stringify('abc')).toString('base64url')}`,
    )
  })

  it('formats the mention with the label escaped like the @ menu does', () => {
    const uri = encodeSessionReferenceUri('session-1ebb')
    expect(formatSessionReferenceMention('session-1ebb', '标题] 带\\括号')).toBe(
      `@[标题\\] 带\\\\括号](${uri})`,
    )
    // No label: the grammar falls back to the id.
    expect(formatSessionReferenceMention('session-1ebb')).toBe(`@[session-1ebb](${uri})`)
  })

  it('isSessionDrag matches only the session drag type', () => {
    expect(isSessionDrag([SESSION_DRAG_TYPE])).toBe(true)
    expect(isSessionDrag(['text/plain', SESSION_DRAG_TYPE])).toBe(true)
    expect(isSessionDrag(['text/plain'])).toBe(false)
    expect(isSessionDrag(null)).toBe(false)
  })
})

describe('session drops on the editor', () => {
  it('a session drag inserts the mention (fallback label) and reports it, not the bare id', () => {
    const { host, editor, options } = mount()
    const view = viewOf(host)
    view.dispatch({ selection: { anchor: view.state.doc.length } })

    const handled = dispatchDrag('drop', host.querySelector<HTMLElement>('.cm-content') as HTMLElement, {
      [SESSION_DRAG_TYPE]: 'session-1ebb43e8',
      'text/plain': 'session-1ebb43e8',
    })
    // dispatchEvent returns false once preventDefault runs: our handler took over.
    expect(handled).toBe(false)
    const expected = `@[会话引用](${encodeSessionReferenceUri('session-1ebb43e8')})`
    // jsdom cannot map pointer coords to a document position (it lands at 0);
    // what matters is the inserted text: the mention, never the raw id.
    expect(options.onChange).toHaveBeenCalledWith(expected)
    expect(host.textContent).not.toContain('session-1ebb43e8')
    expect(view.state.selection.main.head).toBe(expected.length)
    editor.destroy()
    host.remove()
  })

  describe('post-drop title backfill', () => {
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    /** Mount with a resolver and drop a bare-id session drag at the end. */
    function dropWithResolver(resolveSessionTitle?: (id: string) => string | undefined) {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const editor = createMarkdownEditor(host, {
        initial: '',
        placeholder: '写点什么',
        ariaLabel: '笔记本编辑器',
        sessionRefLabel: '会话引用',
        resolveSessionTitle,
        onChange: vi.fn(),
        onSubmit: vi.fn(),
      })
      const content = host.querySelector<HTMLElement>('.cm-content') as HTMLElement
      dispatchDrag('drop', content, { [SESSION_DRAG_TYPE]: 'session-1ebb43e8' })
      return { host, editor }
    }

    it('replaces the placeholder label with the resolved title', () => {
      const { host, editor } = dropWithResolver(() => 'rich-editor 例行检查')
      vi.advanceTimersByTime(100)
      expect(host.textContent).toContain('rich-editor 例行检查')
      expect(host.textContent).not.toContain('会话引用')
      editor.destroy()
      host.remove()
    })

    it('keeps the placeholder when the lookup never resolves (timeout budget, no error)', () => {
      const { host, editor } = dropWithResolver(() => undefined)
      vi.advanceTimersByTime(2000) // Well past the ~1s budget.
      // The post-drop caret sits inside the mention, so the chip widget
      // replaces the raw text in the DOM (display only); the placeholder
      // label must survive intact either way — no title ever replaced it.
      expect(host.textContent).toContain('@会话引用')
      expect(host.textContent).not.toContain('rich-editor 例行检查')
      editor.destroy()
      host.remove()
    })

    it('keeps the placeholder when the title only appears after the budget expires', () => {
      let late = false
      const { host, editor } = dropWithResolver(() => (late ? '迟到的标题' : undefined))
      vi.advanceTimersByTime(1100) // Budget exhausted.
      late = true
      vi.advanceTimersByTime(1000) // Title now available but no attempts remain.
      expect(host.textContent).not.toContain('迟到的标题')
      expect(host.textContent).toContain('会话引用')
      editor.destroy()
      host.remove()
    })

    it('abandons the swap when the user edited the inserted mention before the title arrives', () => {
      const { host, editor } = dropWithResolver(() => 'rich-editor 例行检查')
      // Simulate the user typing right after the drop: the mention is gone
      // from the recorded range by the time the title resolves.
      editor.setText('我改过的文本')
      vi.advanceTimersByTime(100)
      expect(host.textContent).toBe('我改过的文本')
      expect(host.textContent).not.toContain('rich-editor 例行检查')
      editor.destroy()
      host.remove()
    })

    it('degrades to the placeholder when the resolver throws', () => {
      const { host, editor } = dropWithResolver(() => {
        throw new Error('list face missing')
      })
      vi.advanceTimersByTime(200)
      expect(host.textContent).toContain('会话引用')
      editor.destroy()
      host.remove()
    })
  })

  it('an optional label type supplies the mention label', () => {
    const { host, editor, options } = mount()
    dispatchDrag('drop', host.querySelector<HTMLElement>('.cm-content') as HTMLElement, {
      [SESSION_DRAG_TYPE]: 'session-abc',
      'application/x-dsh-session-label': 'rich-editor 例行检查',
    })
    expect(options.onChange).toHaveBeenLastCalledWith(
      `@[rich-editor 例行检查](${encodeSessionReferenceUri('session-abc')})`,
    )
    editor.destroy()
    host.remove()
  })

  it('a plain-text drag declines and keeps the stock splice', () => {
    const { host, editor, options } = mount('原文')
    const view = viewOf(host)
    view.dispatch({ selection: { anchor: view.state.doc.length } })
    const handled = dispatchDrag('drop', host.querySelector<HTMLElement>('.cm-content') as HTMLElement, {
      'text/plain': '拖进来的文本',
    })
    // Not intercepted: the browser's default (stock) drop stays enabled.
    expect(handled).toBe(true)
    void editor
    void options
    editor.destroy()
    host.remove()
  })

  it('dragover marks session drags handled so the surface accepts the drop', () => {
    const { host, editor } = mount()
    const content = host.querySelector<HTMLElement>('.cm-content') as HTMLElement
    expect(dispatchDrag('dragover', content, { [SESSION_DRAG_TYPE]: 's1' })).toBe(false)
    expect(dispatchDrag('dragover', content, { 'text/plain': 's1' })).toBe(true)
    editor.destroy()
    host.remove()
  })

  describe('self-reference declines (host rejects "cannot reference itself"; ui-reference never offers the own composer)', () => {
    function mountWithOwnSession(ownSessionId: string) {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const onSelfDrop = vi.fn()
      const onChange = vi.fn()
      const editor = createMarkdownEditor(host, {
        initial: '已有草稿',
        placeholder: '写点什么',
        ariaLabel: '笔记本编辑器',
        sessionRefLabel: '会话引用',
        ownSessionId,
        onSelfDrop,
        onChange,
        onSubmit: vi.fn(),
      })
      const content = host.querySelector<HTMLElement>('.cm-content') as HTMLElement
      return { host, editor, onSelfDrop, onChange, content }
    }

    it('a drop of the notebook’s own session inserts nothing and fires the light notice', () => {
      const { host, editor, onSelfDrop, onChange, content } = mountWithOwnSession('self-session')
      const handled = dispatchDrag('drop', content, { [SESSION_DRAG_TYPE]: 'self-session' })
      // Handled (the raw drag id must not splice into the document via the
      // stock path), but the document is untouched.
      expect(handled).toBe(false)
      expect(host.textContent).toBe('已有草稿')
      expect(onChange).not.toHaveBeenCalled()
      expect(onSelfDrop).toHaveBeenCalledTimes(1)
      expect(onSelfDrop).toHaveBeenCalledWith('self-session')
      editor.destroy()
      host.remove()
    })

    it('a drop of a different session still inserts the mention', () => {
      const { host, editor, onSelfDrop, onChange, content } = mountWithOwnSession('self-session')
      dispatchDrag('drop', content, { [SESSION_DRAG_TYPE]: 'other-session' })
      // The drop caret sits inside the mention, so the DOM renders the
      // compact chip widget; the document text (onChange) carries the raw
      // mention — display never changes the content. jsdom cannot map the
      // pointer coords, so the drop lands at the caret (0): mention first.
      expect(onChange).toHaveBeenLastCalledWith(
        `@[会话引用](${encodeSessionReferenceUri('other-session')})已有草稿`,
      )
      expect(onSelfDrop).not.toHaveBeenCalled()
      editor.destroy()
      host.remove()
    })

    it('without an own session id every session drag inserts as before', () => {
      const { host, editor, onChange, content } = mountWithOwnSession('')
      dispatchDrag('drop', content, { [SESSION_DRAG_TYPE]: 'self-session' })
      expect(onChange).toHaveBeenLastCalledWith(
        `@[会话引用](${encodeSessionReferenceUri('self-session')})已有草稿`,
      )
      editor.destroy()
      host.remove()
    })
  })
})

describe('decodeSessionReferenceUri', () => {
  it('round-trips the encoder (canonical URI → id)', () => {
    for (const id of ['sess-1', 'a_b-c', '会话-x']) {
      expect(decodeSessionReferenceUri(encodeSessionReferenceUri(id))).toBe(id)
    }
  })

  it('rejects malformed payloads without throwing', () => {
    expect(decodeSessionReferenceUri('dsh-session:!!bad!')).toBeUndefined()
    expect(decodeSessionReferenceUri('https://example.com')).toBeUndefined()
    expect(decodeSessionReferenceUri('dsh-session:')).toBeUndefined()
    // Non-string JSON payload (base64 of "123") decodes to nothing.
    expect(decodeSessionReferenceUri('MTIz')).toBeUndefined()
  })
})
