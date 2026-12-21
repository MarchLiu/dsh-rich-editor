/**
 * Session drag & drop: turning a session row dragged from the sessions list
 * into the same `@[label](dsh-session:…)` Markdown mention the `@` menu
 * inserts. The native list drag (ui-workspace Rows.tsx) writes the bare
 * session id under `application/x-dsh-session` (and under `text/plain` for
 * reorderable rows); with no handler of its own, CodeMirror's stock drop
 * used to splice that raw id into the document. These helpers intercept the
 * DOM drop only for session drags, re-encode the id into the canonical
 * mention (byte-for-byte the grammar.ts format), and let every other drag
 * (files, plain text) fall through untouched.
 */
import { EditorView } from '@codemirror/view'

/** The dataTransfer type the native sessions list writes the dragged id under. */
export const SESSION_DRAG_TYPE = 'application/x-dsh-session'

/**
 * Optional companion type a drag source may write the row title under
 * (none does today — Rows.tsx only writes the id — but a label-bearing
 * type is honored when present, per the drag contract's forward door).
 */
export const SESSION_DRAG_LABEL_TYPE = 'application/x-dsh-session-label'

/** Fallback mention label when no title rides the drag: a short noun phrase, never an error. */
export const SESSION_MENTION_FALLBACK_LABEL = '会话引用'

/** Tuning of the post-drop title backfill (see sessionDropHandlers). */
export interface SessionTitleBackfillOptions {
  /**
   * Synchronous session-title lookup (the sessions controller's list
   * snapshot). Returns undefined when the id is not (yet) listed or carries
   * no title; the backfill then keeps polling until the budget runs out.
   */
  readonly resolveTitle?: (sessionId: string) => string | undefined
  /** Total backfill budget in ms (default 1000). */
  readonly timeoutMs?: number
  /** Poll interval in ms (default 100). */
  readonly pollMs?: number
  /**
   * Delayed-run seam (default window.setTimeout); tests inject an immediate
   * or manually-pumped runner. Returns a cancel handle.
   */
  readonly schedule?: (fn: () => void, ms: number) => () => void
  /**
   * The editor's own session id: a drag of THIS session is a self
   * reference. The host rejects self references at send
   * ("session … cannot reference itself") and ui-reference's own drop
   * targeting never offers the own composer as a target, so the drop
   * declines instead of inserting. Absent: every session drag inserts.
   */
  readonly ownSessionId?: string
  /**
   * Light self-drop feedback — no insert happened, the document is
   * untouched. The editor layer has no UI seat; the panel renders the
   * localized notice (never an alert).
   */
  readonly onSelfDrop?: (sessionId: string) => void
}

/** The stock delayed-run seam. */
const defaultSchedule: NonNullable<SessionTitleBackfillOptions['schedule']> = (fn, ms) => {
  const handle = setTimeout(fn, ms)
  return () => clearTimeout(handle)
}
/** True when this dataTransfer carries a dragged session row. */
export function isSessionDrag(types: readonly string[] | DOMTokenList | null | undefined): boolean {
  if (types === null || types === undefined) return false
  for (const type of types) if (type === SESSION_DRAG_TYPE) return true
  return false
}

/**
 * The mention label for a session drag: the optional label type's value
 * when the source wrote one, otherwise the localized fallback copy.
 */
export function dragLabelOf(dataTransfer: DataTransfer, fallback: string): string {
  const labeled = dataTransfer.getData(SESSION_DRAG_LABEL_TYPE)
  return labeled !== '' ? labeled : fallback
}

/**
 * Base64 of UTF-8 bytes, URL-safe (RFC 4648 §5), padding stripped — the
 * browser-side twin of the host grammar's `bytesToBase64` + replace chain.
 */
function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '')
}

/**
 * Encode a session id as the canonical `dsh-session:` URI: base64url of the
 * UTF-8 JSON string of the id (grammar.ts encodeSessionReferenceUri).
 */
export function encodeSessionReferenceUri(sessionId: string): string {
  return `dsh-session:${bytesToBase64Url(new TextEncoder().encode(JSON.stringify(sessionId)))}`
}

/**
 * The browser-side twin of the host grammar's `decodeSessionReferenceUri`:
 * base64url (RFC 4648 §5) → UTF-8 bytes → JSON string. Returns undefined for
 * every malformed, non-canonical, or non-string payload so callers degrade
 * to their no-op path instead of throwing at a click site.
 */
export function decodeSessionReferenceUri(uri: string): string | undefined {
  if (!uri.startsWith('dsh-session:')) return undefined
  const payload = uri.slice('dsh-session:'.length)
  if (!/^[A-Za-z0-9_-]+$/u.test(payload)) return undefined
  try {
    const padded = payload.replaceAll('-', '+').replaceAll('_', '/')
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
    const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0))
    const decoded: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (typeof decoded !== 'string') return undefined
    return decoded
  } catch {
    return undefined
  }
}

/**
 * Render the Markdown mention: label with `\` and `]` escaped, URI payload
 * canonical — the exact text the `@` menu inserts (formatSessionReferenceMention).
 */
export function formatSessionReferenceMention(sessionId: string, label?: string): string {
  const escaped = (label ?? sessionId).replace(/[\\\]]/gu, match => `\\${match}`)
  return `@[${escaped}](${encodeSessionReferenceUri(sessionId)})`
}

/**
 * The DOM event handlers: dragover keeps the surface a valid drop target for
 * session drags (the list drag writes no text/plain unless reorderable), and
 * drop replaces the id payload with the canonical mention at the pointer
 * position (pointer outside the document falls back to the caret). Every
 * non-session drag declines, so files and text keep the stock behavior.
 *
 * Because no native drag source writes a title, the drop inserts the
 * fallback label first; when `options.resolveTitle` is given, the just
 * inserted mention's label is replaced in place with the session's real
 * title once the lookup returns one (polled within a ~1s budget, since the
 * list snapshot may still be loading). The replacement only fires while the
 * inserted range still holds the exact mention text — any user edit in the
 * meantime abandons the swap silently — and every lookup failure or timeout
 * leaves the placeholder untouched, without console noise.
 */
export function sessionDropHandlers(fallbackLabel: string, options: SessionTitleBackfillOptions = {}) {
  const { resolveTitle, ownSessionId, onSelfDrop, schedule = defaultSchedule } = options
  const timeoutMs = options.timeoutMs ?? 1000
  const pollMs = options.pollMs ?? 100
  /** Poll ceiling derived from the budget: one attempt per poll tick. */
  const maxAttempts = Math.max(1, Math.ceil(timeoutMs / pollMs))

  /**
   * Backfill the mention's label with the resolved title. `from`/`mention`
   * pin the inserted range at insertion time; the swap verifies the range
   * still holds the exact mention before touching it, so an edit that
   * landed meanwhile cancels the replacement instead of corrupting the
   * document. A destroyed view (panel closed) is caught and abandoned.
   */
  const backfillTitle = (view: EditorView, from: number, mention: string, sessionId: string): void => {
    if (resolveTitle === undefined) return
    let attempts = 0
    const attempt = (): void => {
      attempts += 1
      let title: string | undefined
      try {
        title = resolveTitle(sessionId)
      } catch {
        return // A broken lookup degrades to the placeholder, never to noise.
      }
      if (title !== undefined && title !== '') {
        const updated = formatSessionReferenceMention(sessionId, title)
        if (updated !== mention) {
          try {
            if (view.state.sliceDoc(from, from + mention.length) !== mention) return // Edited since the drop.
            view.dispatch({ changes: { from, to: from + mention.length, insert: updated } })
          } catch {
            return // The view died between polls; the placeholder stands.
          }
        }
        return
      }
      if (attempts >= maxAttempts) return // Timed out: the fallback label stays.
      schedule(attempt, pollMs)
    }
    // First attempt on a later tick: the drop event finishes first, and the
    // (possibly still-loading) list snapshot gets a moment to settle.
    schedule(attempt, pollMs)
  }

  return EditorView.domEventHandlers({
    dragover(event): boolean {
      if (!isSessionDrag(event.dataTransfer?.types)) return false
      event.preventDefault()
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'copy'
      return true
    },
    drop(event, view): boolean {
      const dataTransfer = event.dataTransfer
      if (!isSessionDrag(dataTransfer?.types)) return false
      const sessionId = dataTransfer?.getData(SESSION_DRAG_TYPE) ?? ''
      if (sessionId === '') return false
      event.preventDefault()
      event.stopPropagation()
      // Self reference: align with ui-reference (the own composer is never a
      // drop target) and with the host (sends carrying a self reference are
      // rejected). The swallow keeps the raw drag id out of the document;
      // the notice callback carries the light feedback. document unchanged.
      if (ownSessionId !== undefined && sessionId === ownSessionId) {
        onSelfDrop?.(sessionId)
        return true
      }
      const atPointer = view.posAtCoords({ x: event.clientX, y: event.clientY })
      const pos = atPointer ?? view.state.selection.main.head
      const mention = formatSessionReferenceMention(sessionId, dragLabelOf(dataTransfer as DataTransfer, fallbackLabel))
      view.dispatch({
        changes: { from: pos, insert: mention },
        selection: { anchor: pos + mention.length },
        scrollIntoView: true,
      })
      backfillTitle(view, pos, mention, sessionId)
      view.focus()
      return true
    },
  })
}
