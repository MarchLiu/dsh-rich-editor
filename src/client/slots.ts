/**
 * The notebook plugin's injected face. Both target slots
 * (`conversation.input.left` for the toggle, `conversation.input.dock` for
 * the panel) are declared by ui-conversation; this plugin contributes only.
 */

/**
 * The native composer bridge: the narrow face the panel needs over the
 * session's input facade (`conversation.input.for(actx)` → SessionInput).
 * Kept structural so tests mount a plain fake; every write is the facade's
 * single public draft path, so occurrence math and undo history stay whole.
 */
import type { RichEditorDraftSnapshot } from './composer-draft.ts'

export interface RichEditorComposerBridge {
  /** Read the native composer's live draft. */
  getDraft(): string
  /**
   * Replace the native composer's draft (the facade's single write path).
   * A plain string clears inline chips; a snapshot (see composer-draft.ts)
   * restores session mentions as real reference chips — the runtime facade
   * accepts the semantic document, the narrow published contract only
   * names the string case.
   */
  setDraft(text: string | RichEditorDraftSnapshot): void
  /**
   * Subscribe to native draft mutations (the facade's InputState store
   * fires on every machine dispatch).
   * @param fn - change listener (no payload; read via getDraft).
   * @returns the unsubscribe handle.
   */
  subscribe(fn: () => void): () => void
  /**
   * Open the native composer's file-picker dialog (the paperclip verb).
   * Picked files ride the composer's own intake pipeline — uploads become
   * attachment chips in the composer rail, so the notebook's next submit
   * sends them out with the text as ONE submission (see the send path).
   * @returns false when the running host exposes no picker face.
   */
  pickFiles(): boolean
}

/** Shortcut-catalog access handed to the tool-row toggle through its inject. */
export interface RichEditorToggleInjected {
  /**
   * Read the toggle command's effective keycaps from the shortcut catalog
   * (empty while the command is unbound or the host has no shortcut service).
   */
  readonly shortcutKeys: () => readonly string[]
  /** Subscribe to shortcut-catalog changes (rebinds repaint the tooltip). */
  readonly subscribeShortcuts: (listener: () => void) => () => void
}

/** Business verbs handed to the dock panel through its own inject. */
export interface RichEditorInjected {
  /**
   * Send the editor's Markdown as one prompt into the entry's session
   * (queued while a turn runs). Resolves false with the failure already
   * surfaced on the session's composer notice channel, so the panel keeps
   * the draft and stays open.
   * @param text - the serialized Markdown document.
   * @returns true when the prompt was accepted into the session queue.
   */
  readonly submit: (text: string) => Promise<boolean>
  /** The native composer bridge used for open/close handoff and live sync. */
  readonly composer: RichEditorComposerBridge
  /**
   * Synchronous session-title lookup over the sessions controller's list
   * snapshot, used to backfill a dropped session mention's label with the
   * real title. Returns undefined when the id is not (yet) listed or has no
   * title; the placeholder then survives.
   */
  readonly resolveSessionTitle?: (sessionId: string) => string | undefined
  /**
   * The notebook's own session id: a session drag whose id equals this is a
   * self reference — the host rejects it at send and ui-reference's drop
   * targeting never offers the own composer — so the drop declines it.
   * Absent (unknown scope): every session drag inserts as before.
   */
  readonly ownSessionId?: string | undefined
  /**
   * Open (or switch the GUI to) the referenced session — the navigation
   * face behind chip clicks and preview session links. Returns false when
   * the host exposes no navigation or the session is unknown; callers
   * degrade to their no-op without noise.
   */
  readonly openSession?: (sessionId: string) => boolean
}
