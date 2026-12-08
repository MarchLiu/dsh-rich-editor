/**
 * The notebook's application commands, registered into the harness-wide
 * shortcut service (`ctx.shortcuts` from @deepseek-ai/dsh-client-shortcuts).
 * Registration alone delivers the whole settings surface: every command
 * appears in Settings → Shortcuts with its platform default, and the user
 * reviews, rebinds, or resets it there — the plugin owns no settings UI of
 * its own.
 *
 * Default-binding policy (Windows feedback drove this design):
 * - Desktop shells admit any combination (the native layer intercepts
 *   system accelerators), so the classic editing chords — Ctrl/Cmd+B, I, E
 *   and Word-style Ctrl+Alt+1/2/3 headings — are the desktop defaults.
 * - Web shells forbid single-primary chords at registration time
 *   (`isWebBindingAllowed`), so web defaults ride the primary+shift family
 *   instead; browsers may still eat some of those (bookmark bar, DevTools),
 *   which is exactly why the rebinding UI matters.
 * - Formatting commands resolve to `pass` unless the keystroke's target
 *   sits inside the notebook's own CodeMirror surface, so desktop priority
 *   dispatch never hijacks Ctrl+B inside the plain composer or other
   *   editables.
 */
import type { ShortcutBinding, ShortcutCommand, ShortcutCommandId, Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import { EditorView } from '@codemirror/view'
import type { FormatEdit, FormatSelection } from './format.ts'
import {
  toggleBulletListEdit,
  toggleCodeBlockEdit,
  toggleHeadingEdit,
  toggleOrderedListEdit,
  toggleQuoteEdit,
  toggleWrapEdit,
} from './format.ts'

/** The data attribute marking the notebook's CodeMirror host element. */
export const EDITOR_HOST_ATTR = 'data-richeditor-editor'

/** Translate surface for command labels: the locale-bound `t` of `richeditor`. */
export type CommandTranslate = (key: string) => string

/** Formatting command identities owned by this plugin. */
export const COMMAND_IDS = {
  toggle: 'richeditor.notebook.toggle',
  bold: 'richeditor.format.bold',
  italic: 'richeditor.format.italic',
  inlineCode: 'richeditor.format.inlineCode',
  codeBlock: 'richeditor.format.codeBlock',
  bulletList: 'richeditor.format.bulletList',
  orderedList: 'richeditor.format.orderedList',
  quote: 'richeditor.format.quote',
  heading1: 'richeditor.format.heading1',
  heading2: 'richeditor.format.heading2',
  heading3: 'richeditor.format.heading3',
} as const

/** Find the notebook EditorView owning a DOM node, or null outside the notebook. */
export function notebookViewOf(element: Element | null): EditorView | null {
  const host = element?.closest(`[${EDITOR_HOST_ATTR}]`)
  if (!(host instanceof HTMLElement)) return null
  const dom = host.querySelector('.cm-editor')
  if (!(dom instanceof HTMLElement)) return null
  return EditorView.findFromDOM(dom)
}

/** The data attribute marking the tool-row toggle button. */
export const TOGGLE_BUTTON_ATTR = 'data-richeditor-toggle'

/**
 * Route the toggle command to the session the keystroke belongs to. The
 * command registry is window-global while the notebook store is per-session,
 * so instead of reimplementing scope resolution the flip rides the real
 * tool-row button: clicking it performs exactly the mouse path, store
 * scoping included. The keystroke target's own composer seat is preferred;
 * a target outside every seat (page background, terminal) falls back to the
 * document's first visible toggle — the single-session window layout makes
 * that the active conversation in practice.
 * @param target - the keyboard event's DOM target.
 * @returns the flip closure, or null when no composer is mounted.
 */
export function resolveToggleClick(target: Element | null): (() => void) | null {
  const seat = target?.closest('[data-composer-seat]') ?? null
  const withinSeat = seat?.querySelector(`[${TOGGLE_BUTTON_ATTR}]`)
  const button = withinSeat instanceof HTMLElement ? withinSeat
    : document.querySelector(`[${TOGGLE_BUTTON_ATTR}]`)
  if (!(button instanceof HTMLElement)) return null
  return () => { button.click() }
}

/**
 * Read the effective keycap labels of one command from the shortcut catalog.
 * @param catalog - the live shortcut catalog snapshot rows.
 * @param id - the command identity to look up.
 * @returns display keycaps (`['Ctrl', '+', 'Shift', ...]` on Windows,
 *   `[‘⇧’, '⌘', 'E']` style on macOS), empty while unbound or absent.
 */
export function notebookKeysOf(
  catalog: readonly { id: string; keys: readonly string[] }[],
  id: string,
): readonly string[] {
  return catalog.find(row => row.id === id)?.keys ?? []
}

/** Apply one pure formatting edit onto the live view in a single dispatch. */
export function applyFormatEdit(view: EditorView, edit: FormatEdit): void {
  view.dispatch({
    changes: { from: edit.from, to: edit.to, insert: edit.insert },
    selection: { anchor: edit.anchor, head: edit.head },
    scrollIntoView: true,
  })
}

/** Resolve one formatting gesture against the keyboard target's notebook view. */
function formatResolution(target: Element | null, run: (view: EditorView) => void):
  { status: 'handled'; run(): void } | { status: 'pass' } {
  const view = notebookViewOf(target)
  if (view === null) return { status: 'pass' }
  return { status: 'handled', run: () => { run(view) } }
}

/**
 * One formatting command definition: default chords plus the pure-edit
 * adapter. `web` covers macOS/Windows browsers (Linux browsers admit almost
 * no modified chords); either side may be undefined when every admissible
 * combination there is reserved or taken — the command then ships unbound
 * on that profile and the user binds it in Settings → Shortcuts.
 */
interface FormatCommandSpec {
  readonly id: keyof typeof COMMAND_IDS & string
  readonly labelKey: string
  readonly aliases: readonly string[]
  /** macOS/Windows desktop chord; desktop shells admit any combination. */
  readonly desktop: ShortcutBinding
  /**
   * Linux desktop chord when it differs — Linux desktop follows the general
   * reservation rules, so chords like primary+shift+Q (quit protection)
   * cannot ship there. Null ships the command unbound on Linux desktop
   * instead of teaching a surprising non-standard chord.
   */
  readonly desktopLinux?: ShortcutBinding | null
  /** macOS/Windows browser chord within the web admission rules; omitted = unbound there. */
  readonly web?: ShortcutBinding
  readonly edit: (text: string, selection: FormatSelection) => FormatEdit
}

/**
 * The formatting command table. Default chords are conflict-checked against
 * the harness's own command inventory (sidebar, workspace, session, pane,
 * page commands): registration validates every runtime/platform pair, so a
 * single collision on any profile would throw and break activation.
 *
 * Notable tradeoffs, all user-rebindable in Settings → Shortcuts:
 * - Ctrl/Cmd+B is the harness's left-sidebar chord (VSCode convention), so
 *   bold cannot use it anywhere; bold rides primary+shift+B on desktop. The
 *   browser shells already use primary+shift+B for the RIGHT sidebar, hence
 *   the three-modifier web fallback (the only conflict-free family web
 *   admission accepts for this letter).
 * - italic keeps the classic primary+I, free in the whole inventory.
 * - inline code follows Typora's primary+shift+` rather than colliding with
 *   the notebook toggle's primary+shift+E.
 * - headings follow the Microsoft Word chord family Ctrl+Alt+1/2/3, natural
 *   to Windows users and admission-free on every profile.
 */
function formatSpecs(): readonly FormatCommandSpec[] {
  const chord = (code: string, modifiers: readonly ShortcutBinding['modifiers'][number][]): ShortcutBinding => ({ code, modifiers })
  return [
    {
      id: 'bold', labelKey: 'command.bold', aliases: ['bold', 'strong', '加粗'],
      desktop: chord('KeyB', ['primary', 'shift']), web: chord('KeyB', ['primary', 'shift', 'alt']),
      edit: (text, sel) => toggleWrapEdit(text, sel, '**'),
    },
    {
      id: 'italic', labelKey: 'command.italic', aliases: ['italic', 'emphasis', '斜体'],
      desktop: chord('KeyI', ['primary']), web: chord('KeyI', ['primary', 'shift']),
      edit: (text, sel) => toggleWrapEdit(text, sel, '*'),
    },
    {
      id: 'inlineCode', labelKey: 'command.inlineCode', aliases: ['code', 'inline code', '行内代码'],
      desktop: chord('Backquote', ['primary', 'shift']), web: chord('Backquote', ['primary', 'shift']),
      edit: (text, sel) => toggleWrapEdit(text, sel, '`'),
    },
    {
      id: 'codeBlock', labelKey: 'command.codeBlock', aliases: ['code block', 'fence', '代码块'],
      desktop: chord('KeyK', ['primary', 'shift']), web: chord('KeyK', ['primary', 'shift']),
      edit: (text, sel) => toggleCodeBlockEdit(text, sel),
    },
    {
      id: 'bulletList', labelKey: 'command.bulletList', aliases: ['bullets', 'unordered list', '列表'],
      desktop: chord('KeyU', ['primary', 'shift']), web: chord('KeyU', ['primary', 'shift']),
      edit: (text, sel) => toggleBulletListEdit(text, sel),
    },
    {
      id: 'orderedList', labelKey: 'command.orderedList', aliases: ['numbered list', '有序列表'],
      desktop: chord('KeyO', ['primary', 'shift']), web: chord('KeyO', ['primary', 'shift', 'alt']),
      edit: (text, sel) => toggleOrderedListEdit(text, sel),
    },
    {
      // Typora's Ctrl/Cmd+Shift+Q where admissible: Q sits in the harness's
      // quit-protection reservation (primary+KeyQ) outside desktop macOS/
      // Windows, so Linux desktop and the browsers ship unbound instead of
      // teaching a surprising non-standard chord; users bind their own in
      // Settings → Shortcuts.
      id: 'quote', labelKey: 'command.quote', aliases: ['blockquote', 'quote', '引用'],
      desktop: chord('KeyQ', ['primary', 'shift']), desktopLinux: null,
      edit: (text, sel) => toggleQuoteEdit(text, sel),
    },
    {
      id: 'heading1', labelKey: 'command.heading1', aliases: ['heading', 'h1', '标题'],
      desktop: chord('Digit1', ['primary', 'alt']), web: chord('Digit1', ['primary', 'alt']),
      edit: (text, sel) => toggleHeadingEdit(text, sel, 1),
    },
    {
      id: 'heading2', labelKey: 'command.heading2', aliases: ['heading', 'h2', '标题'],
      desktop: chord('Digit2', ['primary', 'alt']), web: chord('Digit2', ['primary', 'alt']),
      edit: (text, sel) => toggleHeadingEdit(text, sel, 2),
    },
    {
      id: 'heading3', labelKey: 'command.heading3', aliases: ['heading', 'h3', '标题'],
      desktop: chord('Digit3', ['primary', 'alt']), web: chord('Digit3', ['primary', 'alt']),
      edit: (text, sel) => toggleHeadingEdit(text, sel, 3),
    },
  ]
}

/**
 * Register every notebook command: the panel toggle plus the formatting
 * table. Each formatting command resolves through the keyboard target, so
 * one registration serves every session's editor instance — the command
 * only fires while the focused surface is a notebook editor.
 * @param shortcuts - the window-local command service.
 * @param t - locale-bound translator of the richeditor namespace.
 * @param toggleTarget - resolve the keyboard target element to the owning
 *   session's flip action, or null when no composer is mounted. Defaults to
 *   the tool-row button click proxy; tests inject a probe instead.
 * @returns one disposer releasing every registration.
 */
export function registerNotebookCommands(
  shortcuts: Pick<Shortcuts, 'register'>,
  t: CommandTranslate,
  toggleTarget: (element: Element | null) => (() => void) | null = resolveToggleClick,
): () => void {
  const disposers: Array<() => void> = []
  // The panel toggle keeps the chord the plugin always used
  // (primary+shift+E), now user-rebindable and — because it is physical-key
  // based — layout-independent, same as the hand-rolled listener it
  // replaces.
  disposers.push(shortcuts.register({
    id: COMMAND_IDS.toggle as ShortcutCommandId,
    label: () => t('command.toggle'),
    aliases: ['notebook', 'markdown', 'rich editor', '笔记本'],
    // web:linux stays unbound like the shell's own chords: the Linux
    // browser admission whitelist rejects modified letter chords entirely.
    defaults: {
      'desktop:macos': { code: 'KeyE', modifiers: ['primary', 'shift'] },
      'desktop:windows': { code: 'KeyE', modifiers: ['primary', 'shift'] },
      'desktop:linux': { code: 'KeyE', modifiers: ['primary', 'shift'] },
      'web:macos': { code: 'KeyE', modifiers: ['primary', 'shift'] },
      'web:windows': { code: 'KeyE', modifiers: ['primary', 'shift'] },
    },
    regions: ['page', 'editable', 'terminal'],
    modals: [],
    resolve: ({ target }) => {
      const flip = toggleTarget(target)
      if (flip === null) return { status: 'pass' }
      return { status: 'handled', run: flip }
    },
  }))
  for (const spec of formatSpecs()) {
    const table: ShortcutCommand['defaults'] = {
      'desktop:macos': spec.desktop,
      'desktop:windows': spec.desktop,
      'desktop:linux': spec.desktopLinux ?? spec.desktop,
      ...(spec.web === undefined ? {} : { 'web:macos': spec.web, 'web:windows': spec.web }),
    }
    // An explicit null desktopLinux ships the command unbound on Linux
    // desktop (the shared chord is reserved there, e.g. quit protection).
    if (spec.desktopLinux === null) {
      delete (table as Record<string, unknown>)['desktop:linux']
    }
    disposers.push(shortcuts.register({
      id: COMMAND_IDS[spec.id as keyof typeof COMMAND_IDS] as ShortcutCommandId,
      label: () => t(spec.labelKey),
      aliases: spec.aliases,
      defaults: table,
      // Formatting only makes sense inside an editable surface; desktop
      // priority dispatch bypasses region checks, so resolve() still
      // re-checks the target belongs to the notebook before acting.
      regions: ['editable'],
      modals: [],
      resolve: ({ target }) => formatResolution(target, (view) => {
        const main = view.state.selection.main
        const edit = spec.edit(view.state.doc.toString(), { from: main.from, to: main.to })
        applyFormatEdit(view, edit)
      }),
    }))
  }
  return () => { for (const dispose of disposers.reverse()) dispose() }
}
