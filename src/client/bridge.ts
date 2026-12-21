/**
 * The native-composer bridge: the notebook's single read/write/subscribe
 * path onto the host conversation service's per-session input facade. The
 * runtime facade accepts the semantic snapshot form (`facade.ts` types the
 * parameter as `DraftInput`) while the published contract only names the
 * string case — the snapshot rides a structural cast on the receiver.
 *
 * Receiver discipline: every facade/hub call keeps method-call syntax. A
 * detached call (`const write = input.setDraft; write(text)`) drops `this`
 * — the same rule the send path documents for `sessionOf`/`sendSession` —
 * and crashes inside the shell before any write lands (observed live as
 * "Cannot set properties of undefined (setting 'recallPosition')"), which
 * left the composer untouched while CodeMirror swallowed the error.
 */
import type { RichEditorDraftSnapshot } from './composer-draft.ts'
import type { RichEditorComposerBridge } from './slots.ts'

/** Structural face of the per-session input facade the bridge touches. */
export interface ComposerInputFace {
  /** Published editor projection + submit-plane state store. */
  readonly state: {
    /** The persistence draft projection (chips expanded to clipboard text). */
    getSnapshot(): { draft?: string | undefined }
    /** Store subscription; the notebook mirrors native edits through it. */
    subscribe(fn: () => void): () => void
  }
  /**
   * Whole-draft write: plain text or the complete semantic document.
   * A method (not an arrow) so the receiver-bound call contract is
   * observable in tests.
   */
  setDraft(value: string | RichEditorDraftSnapshot): void
}

/** Structural face of the conversation service's input hub (runtime-only). */
export interface ComposerHubFace {
  /** The mounted composer's file-picker opener; absent on narrow faces. */
  readonly pickFiles?: ((sessionId: string) => void) | undefined
}

/** Per-call resolution of the session's runtime faces. */
export type ComposerBridgeResolvers =
  /** Both faces, or undefined while the session scope is unresolved. */
  () => { input: ComposerInputFace; hub?: ComposerHubFace | undefined } | undefined

/**
 * Build the composer bridge for one session.
 * @param sessionId - the session whose composer the bridge addresses.
 * @param resolvers - lazy face resolution (the scope may not be queryable
 * yet at inject time; a missed resolution degrades to a no-op bridge).
 * @returns the bridge.
 */
export function createComposerBridge(
  sessionId: string,
  resolvers: ComposerBridgeResolvers,
): RichEditorComposerBridge {
  const resolve = resolvers
  return {
    getDraft: (): string => resolve()?.input.state.getSnapshot().draft ?? '',
    setDraft: (text: string | RichEditorDraftSnapshot): void => {
      // Method-call syntax on the cast receiver: the runtime facade accepts
      // the semantic snapshot; a detached function reference would drop
      // `this` and crash the shell (see the module doc).
      const face = resolve()
      if (face === undefined) return
      const input = face.input as ComposerInputFace
      input.setDraft(text)
    },
    subscribe: (fn: () => void): (() => void) => {
      const face = resolve()
      return face === undefined ? () => {} : face.input.state.subscribe(fn)
    },
    pickFiles: (): boolean => {
      const face = resolve()
      const hub = face?.hub
      if (typeof hub?.pickFiles !== 'function') return false
      hub.pickFiles(sessionId)
      return true
    },
  }
}
