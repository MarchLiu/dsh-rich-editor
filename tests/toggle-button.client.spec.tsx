// @vitest-environment jsdom
/** Toggle behavior: pressed state mirrors the store, clicks flip it, and the
 * tooltip reads the injected shortcut-catalog access — the chord itself is
 * an application command owned by the harness shortcut service (covered in
 * shortcuts-registry.client.spec.ts), not a listener this component hosts. */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { makeTranslate } from './make-translate.ts'
import { RichEditorToggle, type RichEditorToggleProps } from '../src/client/ToggleButton.tsx'
import { createRichEditorStore } from '../src/client/store.ts'
import { zh } from '../src/client/locales.ts'
import { TOGGLE_BUTTON_ATTR } from '../src/client/shortcuts.ts'

const t = makeTranslate(zh) as RichEditorToggleProps['t']
const EMPTY_KEYS: readonly string[] = []
const CTRL_SHIFT_E: readonly string[] = ['Ctrl', '+', 'Shift', '+', 'E']

afterEach(cleanup)

function mount(injected: Partial<Pick<RichEditorToggleProps, 'shortcutKeys' | 'subscribeShortcuts'>> = {}) {
  // Real store instance — the sanctioned zero-machinery path for tests.
  const store = createRichEditorStore().create()
  const props = {
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    t,
    shortcutKeys: () => EMPTY_KEYS,
    subscribeShortcuts: () => () => {},
    ...injected,
  } as RichEditorToggleProps
  render(<RichEditorToggle {...props} />)
  return store
}

describe('RichEditorToggle', () => {
  it('renders the tool-row button with its tooltip copy, unpressed while closed', () => {
    mount({ shortcutKeys: () => CTRL_SHIFT_E })
    const button = screen.getByRole('button', { name: 'Markdown 笔记本 (Ctrl+Shift+E)' })
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it('renders without the chord suffix while the catalog reports no binding', () => {
    mount()
    screen.getByRole('button', { name: 'Markdown 笔记本' })
  })

  it('carries the click-proxy marker attribute the toggle command resolves against', () => {
    mount()
    const button = screen.getByRole('button')
    expect(button.hasAttribute(TOGGLE_BUTTON_ATTR)).toBe(true)
  })

  it('click opens the panel store and the button reads pressed', () => {
    const store = mount({ shortcutKeys: () => CTRL_SHIFT_E })
    const button = screen.getByRole('button', { name: 'Markdown 笔记本 (Ctrl+Shift+E)' })
    fireEvent.click(button)
    expect(store.getSnapshot().open).toBe(true)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button)
    expect(store.getSnapshot().open).toBe(false)
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it('repaints when the shortcut catalog subscription fires', () => {
    let listener: () => void = () => {}
    let keys: readonly string[] = [] as const
    mount({
      shortcutKeys: () => keys,
      subscribeShortcuts: (fn) => { listener = fn; return () => {} },
    })
    screen.getByRole('button', { name: 'Markdown 笔记本' })
    keys = ['⇧', '⌘', 'E']
    act(() => listener())
    screen.getByRole('button', { name: 'Markdown 笔记本 (⇧⌘E)' })
  })
})
