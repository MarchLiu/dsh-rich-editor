/**
 * The notebook toggle: a small control in the composer tool row
 * (`conversation.input.left`). It only flips the shared per-session store's
 * `open` flag; the dock panel owns the editor itself. The keyboard chord is
 * an application command owned by the harness-wide shortcut service (see
 * shortcuts.ts) — this button is its click proxy, so the tooltip reads the
 * live binding out of the injected catalog access and repaints on rebinding.
 */
import { useSyncExternalStore } from 'react'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the ui-conversation SlotMap merge (the input.left entry).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IconListPenOutlineMedium, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
import type { createRichEditorStore } from './store.ts'
import type { RichEditorToggleInjected } from './slots.ts'
import { TOGGLE_BUTTON_ATTR } from './shortcuts.ts'
import css from './ToggleButton.module.css'

/** Full toggle props: tool-row runtime share & shared store seat & locale seat & injected catalog access. */
export type RichEditorToggleProps =
  PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createRichEditorStore>>
  & PropsLocale<'richeditor'>
  & RichEditorToggleInjected

/** Render keycap labels as one chord string (`Ctrl+Shift+E` / `⇧⌘E`). */
function chordLabel(keys: readonly string[]): string {
  // presentBinding emits Windows keycaps with '+' separators as individual
  // entries and macOS keycaps as adjacent symbols; joining preserves both.
  return keys.join('')
}

/** Tool-row toggle button: pressed state mirrors the store, clicks flip it. */
export function RichEditorToggle({ useStore, actions, t, shortcutKeys, subscribeShortcuts }: RichEditorToggleProps) {
  const open = useStore(s => s.open)
  const keys = useSyncExternalStore(subscribeShortcuts, shortcutKeys)
  const label = keys.length > 0 ? chordLabel(keys) : ''
  const tooltip = label === '' ? t('toggle.tooltip') : `${t('toggle.tooltip')} (${label})`
  return (
    <Tooltip label={tooltip} side="top" delayMs={500}>
      <button
        type="button"
        {...{ [TOGGLE_BUTTON_ATTR]: '' }}
        className={clsx(css.toggle, open && css.active)}
        aria-label={tooltip}
        aria-pressed={open}
        {...(label === '' ? {} : { 'aria-keyshortcuts': label })}
        onClick={() => { actions.setOpen(!open) }}
      >
        <IconListPenOutlineMedium size={16} />
      </button>
    </Tooltip>
  )
}
