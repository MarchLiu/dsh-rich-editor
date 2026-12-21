// @vitest-environment jsdom
/**
 * REAL host facade round-trip: the composer push's DraftSnapshot form must
 * survive the actual SessionInputShell — the published draft projection
 * equals the mention text byte for byte, and the chip occurrence carries the
 * ui-reference field values (source 'reference', appearance 'session',
 * clipboardText = the mention). This is the host-side half of the live
 * defect pair: the plugin-side half (receiver binding) is covered by
 * composer-bridge.client.spec.ts.
 *
 * The shell is package-private in @deepseek-ai/dsh-client-ui-conversation
 * and the package publishes no importable runtime build, so the spec loads
 * the sources from the harness checkout this repo's vitest config already
 * targets (DSH_CHECKOUT, default ../deepseek-harness). Both checkout layouts
 * are covered: a harness monorepo (packages/client/ui-conversation/src/…)
 * and an installed dsh root (node_modules/@deepseek-ai/dsh-client-ui-
 * conversation/src/…, the exact code the running host executes). The facade
 * is imported through the `./src/*` subpath specifier so the same resolution
 * face (vitest.config.ts harnessPaths) serves both layouts; the suite skips
 * only when the checkout carries no facade at all.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { composerDraftOf } from '../src/client/composer-draft.ts'
import { encodeSessionReferenceUri } from '../src/client/session-drop.ts'

const harness = process.env.DSH_CHECKOUT
  ?? resolve(import.meta.dirname, '../../deepseek-harness')
const facadeCandidates = [
  // Harness monorepo layout (workspace package).
  resolve(harness, 'packages/client/ui-conversation/src/client/input/facade.ts'),
  // Installed dsh root layout (published package with ./src/* export).
  resolve(harness, 'node_modules/@deepseek-ai/dsh-client-ui-conversation/src/client/input/facade.ts'),
]
const hasFacade = facadeCandidates.some((candidate) => existsSync(candidate))

/**
 * Load the real shell through the specifier, not a relative path: with a
 * custom DSH_CHECKOUT the monorepo-relative path would silently miss (the
 * historical silent skip), while the literal specifier resolves through the
 * same harnessPaths face the rest of the suite uses, in either layout. The
 * specifier must stay an in-place literal — vite leaves `import(variable)`
 * to Node, which cannot resolve it.
 */
async function loadShell(): Promise<{
  SessionInputShell: new (deps: never) => { setDraft(value: unknown): void; dispose(): unknown; state: { getSnapshot(): { draft: string; occurrences: unknown[] } } }
} | undefined> {
  if (!hasFacade) return undefined
  return await import('@deepseek-ai/dsh-client-ui-conversation/src/client/input/facade.ts') as never
}

describe.skipIf(!hasFacade)('real SessionInputShell accepts the push snapshot', () => {
  it('loads the facade from the checkout the suite points at (no silent fallback)', async () => {
    // `?url` resolves through the same pipeline but hands back the physical
    // file vite picked; if resolution ever fell back to this repo's own
    // node_modules copy, the checkout being exercised would silently differ
    // from DSH_CHECKOUT — assert instead.
    const facadeUrl = (await import('@deepseek-ai/dsh-client-ui-conversation/src/client/input/facade.ts?url')).default as string
    const facadePath = decodeURIComponent(facadeUrl.replace(/^\/@fs\//, '/').replace(/^file:\/\//, '')).split('?')[0]!
    expect(facadeCandidates.some((candidate) => facadePath === candidate), `facade resolved to ${facadePath}, expected one of ${facadeCandidates.join(' | ')}`).toBe(true)
  })

  it('a mention snapshot publishes the mention text and one session occurrence', async () => {
    const mod = await loadShell()
    if (mod === undefined) return
    const { SessionInputShell } = mod
    const shell = new (SessionInputShell as new (deps: {
      actx: unknown
      commandAttachments: { serialize: () => Promise<never[]>; release: () => void; unsupportedNotice: () => string }
    }) => {
      setDraft(value: unknown): void
      dispose(): unknown
      state: { getSnapshot(): { draft: string; occurrences: Array<{ source: string; appearance?: string; clipboardText: string; ref: string; offset: number; length: number }> } }
    })({
      actx: {},
      commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
    })
    const uri = encodeSessionReferenceUri('sess-123')
    const text = `前文 @[会话引用](${uri}) 后文`
    const snapshot = composerDraftOf(text)
    // The snapshot must be a structured document, not the plain string.
    expect(typeof snapshot).toBe('object')
    shell.setDraft(snapshot)
    const state = shell.state.getSnapshot()
    // The published draft (what the mirror equality guard and the send path
    // read) expands the chip back to the exact mention text.
    expect(state.draft).toBe(text)
    expect(state.occurrences).toHaveLength(1)
    const occurrence = state.occurrences[0]!
    expect(occurrence.source).toBe('reference')
    expect(occurrence.appearance).toBe('session')
    expect(occurrence.clipboardText).toBe(`@[会话引用](${uri})`)
    expect(occurrence.offset).toBe(3)
    expect(occurrence.length).toBe(`@[会话引用](${uri})`.length)
    // The published draft is the projection (text runs + chip expansions):
    // matching `text` byte for byte already proves the chip node sits in the
    // document between the text runs — no separate editor read needed.
    shell.dispose()
  })

  it('a multi-line snapshot with a mid-document mention restores paragraph structure', async () => {
    const mod = await loadShell()
    if (mod === undefined) return
    const { SessionInputShell } = mod
    const shell = new (SessionInputShell as new (deps: {
      actx: unknown
      commandAttachments: { serialize: () => Promise<never[]>; release: () => void; unsupportedNotice: () => string }
    }) => {
      setDraft(value: unknown): void
      dispose(): unknown
      state: { getSnapshot(): { draft: string; occurrences: unknown[] } }
    })({
      actx: {},
      commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
    })
    const mention = `@[会话引用](${encodeSessionReferenceUri('sess-9')})`
    const text = `- 要点一\n看看 ${mention}\n- 要点二`
    shell.setDraft(composerDraftOf(text))
    const state = shell.state.getSnapshot()
    expect(state.draft).toBe(text)
    expect(state.occurrences).toHaveLength(1)
    shell.dispose()
  })
})
