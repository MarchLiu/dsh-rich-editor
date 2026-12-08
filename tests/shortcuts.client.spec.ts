// @vitest-environment jsdom
/** Shortcut command registration: the toggle plus the formatting table
 *  register into the harness-wide service with conflict-free defaults, the
 *  formatting resolution only fires inside the notebook's own CodeMirror
 *  surface, and the toggle routes to the composer seat's tool-row button. */
import { describe, expect, it, vi } from 'vitest'
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { normalizeBinding, isWebBindingAllowed, bindingIssue } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import { COMMAND_IDS, EDITOR_HOST_ATTR, TOGGLE_BUTTON_ATTR, notebookKeysOf, registerNotebookCommands, resolveToggleClick } from '../src/client/shortcuts.ts'
import { createMarkdownEditor } from '../src/client/editor.ts'

/** Harness-owned combinations the defaults must never collide with, mined
 *  from the shell packages (sidebar, workspace, session, pane, page).
 *  Collision validation is per runtime:platform pair, so each row names the
 *  shell family that owns the combination. */
const HARNESS_OCCUPIED: ReadonlyArray<{ shell: 'desktop' | 'web' | 'both'; code: string; modifiers: readonly string[] }> = [
  // sidebar.left.toggle — desktop primary+B, web primary+alt+B
  { shell: 'desktop', code: 'KeyB', modifiers: ['primary'] },
  { shell: 'web', code: 'KeyB', modifiers: ['primary', 'alt'] },
  // sidebar.right.toggle — desktop primary+alt+B, web primary+shift+B
  { shell: 'desktop', code: 'KeyB', modifiers: ['primary', 'alt'] },
  { shell: 'web', code: 'KeyB', modifiers: ['primary', 'shift'] },
  // session.new / session.search / workspace.add — desktop primary+N/K/O, web primary+alt+N/K/O
  { shell: 'desktop', code: 'KeyN', modifiers: ['primary'] },
  { shell: 'desktop', code: 'KeyK', modifiers: ['primary'] },
  { shell: 'desktop', code: 'KeyO', modifiers: ['primary'] },
  { shell: 'web', code: 'KeyN', modifiers: ['primary', 'alt'] },
  { shell: 'web', code: 'KeyK', modifiers: ['primary', 'alt'] },
  { shell: 'web', code: 'KeyO', modifiers: ['primary', 'alt'] },
  // workspace.openLocal — desktop primary+alt+O, web primary+shift+O
  { shell: 'desktop', code: 'KeyO', modifiers: ['primary', 'alt'] },
  { shell: 'web', code: 'KeyO', modifiers: ['primary', 'shift'] },
  // browser.new — desktop primary+T, web primary+alt+T
  { shell: 'desktop', code: 'KeyT', modifiers: ['primary'] },
  { shell: 'web', code: 'KeyT', modifiers: ['primary', 'alt'] },
  // workspace.files — desktop primary+P, web primary+alt+P
  { shell: 'desktop', code: 'KeyP', modifiers: ['primary'] },
  { shell: 'web', code: 'KeyP', modifiers: ['primary', 'alt'] },
  // settings.open / shortcuts.open — primary+Comma / primary+Slash, web primary+alt+Comma
  { shell: 'both', code: 'Comma', modifiers: ['primary'] },
  { shell: 'web', code: 'Comma', modifiers: ['primary', 'alt'] },
  { shell: 'both', code: 'Slash', modifiers: ['primary'] },
  // pane.split — primary+Backslash; pane.fullscreen — primary+alt+Enter
  { shell: 'both', code: 'Backslash', modifiers: ['primary'] },
  { shell: 'both', code: 'Enter', modifiers: ['primary', 'alt'] },
  // page.close / page.refresh — desktop primary+W/R, web primary+alt+W/R
  { shell: 'desktop', code: 'KeyW', modifiers: ['primary'] },
  { shell: 'desktop', code: 'KeyR', modifiers: ['primary'] },
  { shell: 'web', code: 'KeyW', modifiers: ['primary', 'alt'] },
  { shell: 'web', code: 'KeyR', modifiers: ['primary', 'alt'] },
  // session.rename / session.fork — primary+alt+G/F everywhere, fork web primary+shift+F
  { shell: 'both', code: 'KeyG', modifiers: ['primary', 'alt'] },
  { shell: 'both', code: 'KeyF', modifiers: ['primary', 'alt'] },
  { shell: 'web', code: 'KeyF', modifiers: ['primary', 'shift'] },
  // session.archive — primary+shift+A desktop, primary+alt+A web
  { shell: 'desktop', code: 'KeyA', modifiers: ['primary', 'shift'] },
  { shell: 'web', code: 'KeyA', modifiers: ['primary', 'alt'] },
  // terminal.new — control+Backquote on desktop and web (control IS the
  // windows/linux primary; pinned so a future edit never drifts onto it)
  { shell: 'both', code: 'Backquote', modifiers: ['control'] },
  // inspector — primary+shift+Period everywhere
  { shell: 'both', code: 'Period', modifiers: ['primary', 'shift'] },
]

/** Capture registrations in a minimal Shortcuts-shaped fake. */
function fakeShortcuts() {
  const commands: ShortcutCommand[] = []
  return {
    commands,
    register: (command: ShortcutCommand): (() => void) => {
      commands.push(command)
      return () => { commands.splice(commands.indexOf(command), 1) }
    },
  }
}

/** The union modifier set, expanded per the harness's logical primary. */
function expand(binding: { code: string; modifiers: readonly string[] }, platform: 'macos' | 'windows') {
  return normalizeBinding(binding as never, platform)
}

describe('registerNotebookCommands', () => {
  const t = (key: string): string => key

  it('registers the toggle plus ten formatting commands', () => {
    const { commands, register } = fakeShortcuts()
    const dispose = registerNotebookCommands({ register }, t, () => null)
    expect(commands.map(command => command.id)).toEqual([
      COMMAND_IDS.toggle,
      COMMAND_IDS.bold,
      COMMAND_IDS.italic,
      COMMAND_IDS.inlineCode,
      COMMAND_IDS.codeBlock,
      COMMAND_IDS.bulletList,
      COMMAND_IDS.orderedList,
      COMMAND_IDS.quote,
      COMMAND_IDS.heading1,
      COMMAND_IDS.heading2,
      COMMAND_IDS.heading3,
    ])
    dispose()
    expect(commands).toEqual([])
  })

  it('labels resolve through the locale translator', () => {
    const { commands, register } = fakeShortcuts()
    registerNotebookCommands({ register }, t)
    expect(commands[0]?.label()).toBe('command.toggle')
    expect(commands[1]?.label()).toBe('command.bold')
  })

  it('every default is valid, browser-admissible on web, and conflict-free against the harness inventory', () => {
    const { commands, register } = fakeShortcuts()
    registerNotebookCommands({ register }, t)
    const seen = new Set<string>()
    for (const command of commands) {
      for (const profile of ['desktop:macos', 'desktop:windows', 'desktop:linux', 'web:macos', 'web:windows', 'web:linux'] as const) {
        const declared = command.defaults[profile]
        // Deliberately unbound profiles: web:linux everywhere (the Linux
        // browser admission whitelist rejects modified letter chords), plus
        // the quote chord outside desktop macOS/Windows (primary+KeyQ is
        // quit-protection reserved).
        if (profile === 'web:linux'
          || (command.id === COMMAND_IDS.quote && (profile.startsWith('web') || profile === 'desktop:linux'))) {
          expect(declared, `${command.id} should stay unbound on ${profile}`).toBeUndefined()
          continue
        }
        expect(declared, `${command.id} missing ${profile}`).toBeDefined()
        if (declared === undefined) continue
        const platform = profile.endsWith('macos') ? 'macos' as const : 'windows' as const
        const normalized = expand(declared, platform)
        // No harness reservation and no browser rejection.
        expect(bindingIssue(normalized, profile.startsWith('web') ? 'web' : 'desktop', platform), `${command.id} ${profile}`).toBeNull()
        if (profile.startsWith('web')) {
          expect(isWebBindingAllowed(normalized, platform), `${command.id} web-admission ${profile}`).toBe(true)
        }
        // No two of OUR commands share one combination on one profile.
        const key = `${profile}:${[...normalized.modifiers].join('+')}+${normalized.code}`
        expect(seen.has(key), `${command.id} internal collision ${key}`).toBe(false)
        seen.add(key)
        // No collision with the harness-owned inventory on the same shell.
        const shell = profile.startsWith('web') ? 'web' : 'desktop'
        for (const occupied of HARNESS_OCCUPIED) {
          if (occupied.shell !== 'both' && occupied.shell !== shell) continue
          const other = expand(occupied, platform)
          const sameModifiers = other.modifiers.join('+') === normalized.modifiers.join('+')
          expect(sameModifiers && other.code === normalized.code,
            `${command.id} ${profile} collides with harness ${occupied.modifiers}+${occupied.code}`).toBe(false)
        }
      }
    }
  })

  it('the toggle command resolves through the injected target probe', () => {
    const { commands, register } = fakeShortcuts()
    const flip = vi.fn()
    registerNotebookCommands({ register }, t, element => element === null ? null : flip)
    const toggle = commands.find(command => command.id === COMMAND_IDS.toggle) as ShortcutCommand
    const probe = document.createElement('div')
    const resolution = toggle.resolve({ region: 'editable', modal: null, target: probe })
    expect(resolution.status).toBe('handled')
    if (resolution.status === 'handled') resolution.run()
    expect(flip).toHaveBeenCalledTimes(1)
    // Outside every composer seat the command passes the keystroke through.
    expect(toggle.resolve({ region: 'page', modal: null, target: null }).status).toBe('pass')
  })

  it('formatting commands pass outside the notebook and run inside it', () => {
    const host = document.createElement('div')
    host.setAttribute(EDITOR_HOST_ATTR, '')
    document.body.appendChild(host)
    const editor = createMarkdownEditor(host, {
      initial: 'hello world',
      placeholder: '',
      ariaLabel: 'notebook',
      onChange: () => {},
      onSubmit: () => {},
    })
    const dom = host.querySelector('.cm-content')
    expect(dom instanceof HTMLElement).toBe(true)

    const { commands, register } = fakeShortcuts()
    registerNotebookCommands({ register }, t)
    const bold = commands.find(command => command.id === COMMAND_IDS.bold) as ShortcutCommand

    // Outside the notebook: pass — desktop priority dispatch must never
    // hijack the chord inside the plain composer.
    const outsider = document.createElement('div')
    expect(bold.resolve({ region: 'editable', modal: null, target: outsider }).status).toBe('pass')

    // Inside the notebook: the word at the caret gets wrapped. Select
    // `hello` first so the ranged path is what runs.
    const inside = bold.resolve({ region: 'editable', modal: null, target: dom as Element })
    expect(inside.status).toBe('handled')
    if (inside.status === 'handled') inside.run()
    // Caret sat at document start with no selection: `hello` is the word at
    // position 0, so the wrap covers it.
    expect((host.querySelector('.cm-content') as HTMLElement).textContent).toBe('**hello** world')
    editor.destroy()
    host.remove()
  })
})

describe('resolveToggleClick', () => {
  it('prefers the toggle inside the target element composer seat', () => {
    document.body.innerHTML = `
      <div data-composer-seat id="a"><button ${TOGGLE_BUTTON_ATTR} id="ta"></button><div id="inside-a"></div></div>
      <div data-composer-seat id="b"><button ${TOGGLE_BUTTON_ATTR} id="tb"></button></div>
    `
    const inside = document.getElementById('inside-a') as HTMLElement
    const flip = resolveToggleClick(inside)
    expect(flip).not.toBeNull()
    const clicks: string[] = []
    document.getElementById('ta')?.addEventListener('click', () => clicks.push('ta'))
    document.getElementById('tb')?.addEventListener('click', () => clicks.push('tb'))
    flip?.()
    expect(clicks).toEqual(['ta'])
    document.body.innerHTML = ''
  })

  it('falls back to the document first visible toggle outside every seat', () => {
    document.body.innerHTML = `<div data-composer-seat><button ${TOGGLE_BUTTON_ATTR} id="ta"></button></div>`
    const outsider = document.createElement('div')
    document.body.appendChild(outsider)
    const flip = resolveToggleClick(outsider)
    expect(flip).not.toBeNull()
    document.body.innerHTML = ''
  })

  it('returns null when no composer is mounted', () => {
    document.body.innerHTML = ''
    expect(resolveToggleClick(document.createElement('div'))).toBeNull()
  })
})

describe('notebookKeysOf', () => {
  it('reads the effective keycaps of the toggle command', () => {
    const catalog = [{ id: COMMAND_IDS.toggle as string, keys: ['Ctrl', '+', 'Shift', '+', 'E'] }]
    expect(notebookKeysOf(catalog, COMMAND_IDS.toggle)).toEqual(['Ctrl', '+', 'Shift', '+', 'E'])
    expect(notebookKeysOf(catalog, 'richeditor.format.bold')).toEqual([])
  })
})
