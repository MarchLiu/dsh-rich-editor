// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createMarkdownEditor } from '../src/client/editor.ts'
import { EDITOR_HOST_ATTR } from '../src/client/shortcuts.ts'

function mount(text = 'hello world') {
  const host = document.createElement('div')
  host.setAttribute(EDITOR_HOST_ATTR, '')
  document.body.appendChild(host)
  const editor = createMarkdownEditor(host, {
    initial: text, placeholder: '', ariaLabel: 'n',
    onChange: () => {}, onSubmit: () => {},
  })
  return { host, editor, content: host.querySelector('.cm-content') as HTMLElement }
}

function keydown(content: HTMLElement, code: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { code, key: code.replace(/^Key|^Digit/, ''), bubbles: true, cancelable: true, ...init })
  content.dispatchEvent(event)
  return event
}

describe('formatting chords pass through the CodeMirror keymap unconsumed', () => {
  it('Ctrl+Shift+B (bold) is not consumed', () => {
    const { host, editor, content } = mount()
    const event = keydown(content, 'KeyB', { ctrlKey: true, shiftKey: true })
    expect(event.defaultPrevented).toBe(false)
    editor.destroy(); host.remove()
  })
  it('Ctrl+I (italic) is not consumed (stock Mod-i dropped)', () => {
    const { host, editor, content } = mount()
    const event = keydown(content, 'KeyI', { ctrlKey: true })
    expect(event.defaultPrevented).toBe(false)
    editor.destroy(); host.remove()
  })
  it('Ctrl+Shift+K (code block) is not consumed (stock Shift-Mod-k dropped)', () => {
    const { host, editor, content } = mount()
    const event = keydown(content, 'KeyK', { ctrlKey: true, shiftKey: true })
    expect(event.defaultPrevented).toBe(false)
    editor.destroy(); host.remove()
  })
  it('Ctrl+Shift+` (inline code) is not consumed', () => {
    const { host, editor, content } = mount()
    const event = keydown(content, 'Backquote', { ctrlKey: true, shiftKey: true })
    expect(event.defaultPrevented).toBe(false)
    editor.destroy(); host.remove()
  })
  it('Ctrl+Alt+1 (heading) is not consumed', () => {
    const { host, editor, content } = mount()
    const event = keydown(content, 'Digit1', { ctrlKey: true, altKey: true })
    expect(event.defaultPrevented).toBe(false)
    editor.destroy(); host.remove()
  })
  it('Ctrl+Shift+E/U/O/Q pass too', () => {
    const { host, editor, content } = mount()
    for (const code of ['KeyE', 'KeyU', 'KeyO', 'KeyQ']) {
      const event = keydown(content, code, { ctrlKey: true, shiftKey: true })
      expect(event.defaultPrevented, code).toBe(false)
    }
    editor.destroy(); host.remove()
  })
})
