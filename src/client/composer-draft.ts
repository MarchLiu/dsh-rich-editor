/**
 * The composer push path's mention conversion (item: real reference chips in
 * the native composer). The composer's runtime draft write accepts either a
 * plain string (chips removed — the narrow `SessionInput.setDraft(text:
 * string)` contract) or the full semantic `DraftSnapshot` the persistence
 * layer stores: `{ text, references }` where each reference names an exact,
 * ordered, non-overlapping span of `text` whose slice equals its
 * `clipboardText` (conversation/draft.ts `snapshotSchema`). Chips ride that
 * snapshot: the composer's Lexical editor restores them as real reference
 * chips, while its published draft projection expands each chip back to its
 * clipboard text — which is the mention itself — so the mirrored-draft
 * equality guards keep holding byte for byte.
 *
 * The snapshot's reference fields mirror exactly what ui-reference's drop
 * path inserts (`session-drop.ts` of dsh-client-ui-reference): source
 * `'reference'`, `ref` = the canonical mention, appearance `'session'`.
 */
import { collectSessionChips } from './session-chip.ts'
import { decodeSessionReferenceUri } from './session-drop.ts'

/** One structured reference in a composer draft snapshot. */
export interface RichEditorDraftReference {
  /** Reference source name (ui-reference's own source is `'reference'`). */
  source: string
  /** Source-local id: the canonical mention text. */
  ref: string
  /** UTF-16 offset of the mention inside the snapshot text. */
  offset: number
  /** Span length (must equal clipboardText.length; the mention itself). */
  length: number
  /** Unescaped chip label. */
  label: string
  /** Composer display kind for the chip. */
  appearance?: 'session' | 'file' | 'folder'
  /** The exact draft text the chip occupies. */
  clipboardText: string
  /**
   * Decoded session id, carried for click-through callers. The composer's
   * snapshot import copies only the schema fields, so this never reaches the
   * editor's occurrence model.
   */
  sessionId?: string | undefined
}

/** Semantic draft the composer restores as a chip-bearing document. */
export interface RichEditorDraftSnapshot {
  readonly text: string
  readonly references: readonly RichEditorDraftReference[]
}

/** Un-escape a grammar label (`\\` → `\`, `\]` → `]`). */
function unescapeLabel(raw: string): string {
  return raw.replace(/\\(.)/gu, '$1')
}

/**
 * Split one mention into its label and canonical URI. `mention` is a whole
 * match of the chip grammar; `uriFrom` points at its `](` tail head.
 */
export function mentionPartsOf(mention: string, uriFrom: number): { label: string; uri: string } {
  // Layout: `@[label](uri)` — indices 0/1 are `@[`, the raw label occupies
  // 2..uriFrom-1 inclusive (the `]` sits at uriFrom), so the slice end is
  // uriFrom.
  const label = unescapeLabel(mention.slice(2, Math.max(2, uriFrom)))
  const uri = mention.slice(uriFrom + 2, mention.length - 1)
  return { label, uri }
}

/**
 * Convert notebook Markdown into the composer's draft input: plain text
 * passes through untouched; text holding session mentions becomes a
 * structured snapshot whose references render as real composer chips.
 */
export function composerDraftOf(text: string): string | RichEditorDraftSnapshot {
  const chips = collectSessionChips(text)
  if (chips.length === 0) return text
  const references = chips.map(({ from, to, uriFrom }) => {
    const mention = text.slice(from, to)
    // mentionPartsOf works in mention-local coordinates; the collected
    // offsets are document-relative.
    const { label, uri } = mentionPartsOf(mention, uriFrom - from)
    return {
      source: 'reference',
      ref: mention,
      offset: from,
      length: mention.length,
      label,
      appearance: 'session' as const,
      clipboardText: mention,
      // Carried for callers that need the id (host snapshot schema strips it;
      // harmless extra data pre-schema on the facade's runtime write path).
      sessionId: decodeSessionReferenceUri(uri),
    }
  })
  return { text, references }
}
