// @vitest-environment jsdom
/** End-to-end shortcut registration against the REAL harness registry: the
 *  shell's own command inventory is replayed into a fresh ShortcutRegistry
 *  for every runtime/platform pair, then the notebook commands register on
 *  top — production throws on any conflicting or inadmissible default, so
 *  a clean run IS the conflict proof. After registration the dispatch path
 *  is exercised end to end: a Ctrl+Shift+E-equivalent gesture resolves the
 *  toggle, and a formatting chord rewrites the notebook document while the
 *  same chord passes through untouched outside it. */
import { describe, expect, it, vi } from 'vitest'
import { ShortcutRegistry } from '@deepseek-ai/dsh-client-shortcuts/src/client/registry.ts'
import type { ShortcutCommand, ShortcutCommandId, ShortcutContext } from '@deepseek-ai/dsh-client-shortcuts/client'
import { COMMAND_IDS, EDITOR_HOST_ATTR, registerNotebookCommands } from '../src/client/shortcuts.ts'
import { createMarkdownEditor } from '../src/client/editor.ts'

/** One replay row of the harness shell's own registrations. */
interface ReplayRow {
  readonly id: string
  readonly defaults: ShortcutCommand['defaults']
}

/** The host inventory, mirrored from the shell packages (see the static
 *  inventory test for the conflict table). Regions cover every surface so
 *  the replayed dispatch never masks a real collision. */
function harnessInventory(): readonly ReplayRow[] {
  // The shell declares web defaults for macOS/Windows only — the Linux
  // browser admission whitelist rejects modified letter chords entirely.
  const every = (binding: { code: string; modifiers: readonly string[] }, webBinding?: { code: string; modifiers: readonly string[] }): ReplayRow['defaults'] => ({
    'desktop:macos': binding, 'desktop:windows': binding, 'desktop:linux': binding,
    'web:macos': webBinding ?? binding, 'web:windows': webBinding ?? binding,
  }) as ReplayRow['defaults']
  const rows: Array<[string, ReturnType<typeof every>]> = [
    ['sidebar.left.toggle', every({ code: 'KeyB', modifiers: ['primary'] }, { code: 'KeyB', modifiers: ['primary', 'alt'] })],
    ['sidebar.right.toggle', every({ code: 'KeyB', modifiers: ['primary', 'alt'] }, { code: 'KeyB', modifiers: ['primary', 'shift'] })],
    ['session.new', every({ code: 'KeyN', modifiers: ['primary'] }, { code: 'KeyN', modifiers: ['primary', 'alt'] })],
    ['session.search', every({ code: 'KeyK', modifiers: ['primary'] }, { code: 'KeyK', modifiers: ['primary', 'alt'] })],
    ['workspace.add', every({ code: 'KeyO', modifiers: ['primary'] }, { code: 'KeyO', modifiers: ['primary', 'alt'] })],
    ['workspace.openLocal', every({ code: 'KeyO', modifiers: ['primary', 'alt'] }, { code: 'KeyO', modifiers: ['primary', 'shift'] })],
    ['browser.new', every({ code: 'KeyT', modifiers: ['primary'] }, { code: 'KeyT', modifiers: ['primary', 'alt'] })],
    ['workspace.files', every({ code: 'KeyP', modifiers: ['primary'] }, { code: 'KeyP', modifiers: ['primary', 'alt'] })],
    ['settings.open', every({ code: 'Comma', modifiers: ['primary'] }, { code: 'Comma', modifiers: ['primary', 'alt'] })],
    ['shortcuts.open', every({ code: 'Slash', modifiers: ['primary'] })],
    ['pane.split', every({ code: 'Backslash', modifiers: ['primary'] })],
    ['pane.fullscreen.toggle', every({ code: 'Enter', modifiers: ['primary', 'alt'] })],
    ['page.close', every({ code: 'KeyW', modifiers: ['primary'] }, { code: 'KeyW', modifiers: ['primary', 'alt'] })],
    ['page.refresh', every({ code: 'KeyR', modifiers: ['primary'] }, { code: 'KeyR', modifiers: ['primary', 'alt'] })],
    ['session.rename', every({ code: 'KeyG', modifiers: ['primary', 'alt'] })],
    ['session.fork', every({ code: 'KeyF', modifiers: ['primary', 'alt'] }, { code: 'KeyF', modifiers: ['primary', 'shift'] })],
    ['session.archive', every({ code: 'KeyA', modifiers: ['primary', 'shift'] }, { code: 'KeyA', modifiers: ['primary', 'alt'] })],
    ['terminal.new', every({ code: 'Backquote', modifiers: ['control'] })],
    ['inspector.toggle', every({ code: 'Period', modifiers: ['primary', 'shift'] })],
  ]
  return rows.map(([id, defaults]) => ({ id, defaults }))
}

/** Mount one registry per shell profile with the host inventory replayed. */
function replayShell(runtime: 'desktop' | 'web', platform: 'macos' | 'windows' | 'linux'): ShortcutRegistry {
  const registry = new ShortcutRegistry(runtime, platform)
  for (const row of harnessInventory()) {
    registry.register({
      id: row.id as ShortcutCommandId,
      label: () => row.id,
      aliases: [],
      defaults: row.defaults,
      regions: ['page', 'editable', 'terminal'],
      modals: [],
      resolve: () => ({ status: 'pass' }),
    })
  }
  return registry
}

const t = (key: string): string => key

/** One gesture object for the dispatch path. */
function gesture(code: string, modifiers: Partial<Record<'control' | 'alt' | 'shift' | 'meta', boolean>>) {
  return {
    code,
    control: modifiers.control ?? false,
    alt: modifiers.alt ?? false,
    shift: modifiers.shift ?? false,
    meta: modifiers.meta ?? false,
    repeat: false,
    composing: false,
    defaultPrevented: false,
  }
}

/** The dispatch context for a target inside or outside the notebook. */
function contextFor(target: Element | null): ShortcutContext {
  return { region: target === null ? 'page' : 'editable', modal: null, target }
}

describe('ShortcutRegistry end-to-end', () => {
  for (const runtime of ['desktop', 'web'] as const) {
    for (const platform of ['macos', 'windows', 'linux'] as const) {
      it(`${runtime}:${platform} — every command registers conflict-free over the host inventory`, () => {
        const registry = replayShell(runtime, platform)
        // The real registry throws on inadmissible or conflicting defaults;
        // a clean return is the complete registration proof.
        const dispose = registerNotebookCommands(registry, t, () => null)
        const ids = registry.catalog.getSnapshot().map(row => row.id)
        for (const id of Object.values(COMMAND_IDS)) expect(ids).toContain(id)
        // Every command carries a non-null effective binding free of
        // issues — except deliberately unbound profiles: web:linux for the
        // whole family (the admission whitelist rejects modified letter
        // chords), and the quote command outside desktop macOS/Windows
        // (primary+KeyQ is quit-protection reserved).
        for (const row of registry.catalog.getSnapshot()) {
          if (!String(row.id).startsWith('richeditor.')) continue
          const unboundByDesign = (runtime === 'web' && platform === 'linux')
            || (row.id === COMMAND_IDS.quote && (runtime === 'web' || platform === 'linux'))
          if (unboundByDesign) {
            expect(row.binding, `${row.id} unexpectedly bound on ${runtime}:${platform}`).toBeNull()
            continue
          }
          expect(row.issue, `${row.id} issue`).toBeNull()
          expect(row.binding, `${row.id} unbound on ${runtime}:${platform}`).not.toBeNull()
          expect(row.conflicts, `${row.id} conflicts`).toEqual([])
        }
        dispose()
      })
    }
  }

  it('a windows web Ctrl+Shift+E gesture dispatches the toggle through the registry', () => {
    const registry = replayShell('web', 'windows')
    const flip = vi.fn()
    const target = document.createElement('div')
    document.body.appendChild(target)
    registerNotebookCommands(registry, t, () => flip)
    const outcome = registry.dispatch(
      gesture('KeyE', { control: true, shift: true }),
      contextFor(target),
      () => {},
    )
    expect(outcome.status).toBe('handled')
    expect(flip).toHaveBeenCalledTimes(1)
    target.remove()
  })

  it('the bold chord rewrites the notebook document but passes outside it', () => {
    const registry = replayShell('desktop', 'windows')
    registerNotebookCommands(registry, t)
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
    const content = host.querySelector('.cm-content') as HTMLElement
    let consumed = false
    const inside = registry.dispatch(
      gesture('KeyB', { control: true, shift: true }),
      contextFor(content),
      () => { consumed = true },
    )
    expect(inside.status).toBe('handled')
    expect(consumed).toBe(true)
    expect(content.textContent).toBe('**hello** world')

    // Outside the notebook the same chord passes unconsumed, so the plain
    // composer (or the browser) keeps it.
    const outsider = document.createElement('div')
    document.body.appendChild(outsider)
    let consumedOutside = false
    const outside = registry.dispatch(
      gesture('KeyB', { control: true, shift: true }),
      contextFor(outsider),
      () => { consumedOutside = true },
    )
    expect(outside.status).toBe('pass')
    expect(consumedOutside).toBe(false)
    editor.destroy()
    host.remove()
    outsider.remove()
  })

  it('the heading chord follows the Word Ctrl+Alt+1 family on windows', () => {
    const registry = replayShell('desktop', 'windows')
    registerNotebookCommands(registry, t)
    const host = document.createElement('div')
    host.setAttribute(EDITOR_HOST_ATTR, '')
    document.body.appendChild(host)
    const editor = createMarkdownEditor(host, {
      initial: 'title',
      placeholder: '',
      ariaLabel: 'notebook',
      onChange: () => {},
      onSubmit: () => {},
    })
    const content = host.querySelector('.cm-content') as HTMLElement
    const outcome = registry.dispatch(
      gesture('Digit1', { control: true, alt: true }),
      contextFor(content),
      () => {},
    )
    expect(outcome.status).toBe('handled')
    expect(content.textContent).toBe('# title')
    editor.destroy()
    host.remove()
  })
})
