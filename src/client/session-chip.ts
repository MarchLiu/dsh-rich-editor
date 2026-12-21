/**
 * Session-reference chips: the `@[label](dsh-session:…)` mentions that the
 * drag & drop path (session-drop.ts) and the `@` menu insert render as
 * styled "chip" text inside the CodeMirror surface. Copy, preview, submit
 * and the exported Markdown all still read the raw mention.
 *
 * Display states:
 * - Away from the chip (or with a selection): mark decorations only — the
 *   full mention stays in the DOM, selectable and editable; the chip look is
 *   CSS only, and the URI tail reads faded and smaller.
 * - With the caret inside the mention: the whole mention is swapped for a
 *   widget rendering just `@label` (compact chip). The mention span is
 *   atomic in that state, so cursor motion cannot park inside it, and a
 *   Backspace landing on the chip removes the whole mention in one undoable
 *   step instead of shaving fragments off the URI. The document is never
 *   touched by display: selection copies read the raw Markdown.
 *
 * Click-through: a plain left mousedown on the chip area activates the
 * referenced session through the injected navigation face; modified clicks
 * (shift/alt/cmd/ctrl) fall through to the stock caret placement, and every
 * navigation refusal (no face, unknown session) degrades to the same stock
 * behavior without noise.
 */
import { Prec, RangeSetBuilder, type Extension } from '@codemirror/state'
import { mentionPartsOf } from './composer-draft.ts'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { decodeSessionReferenceUri } from './session-drop.ts'

/**
 * The `dsh-session:` URI payload: base64url (RFC 4648 §5, padding stripped)
 * of the UTF-8 JSON string of a session id — always `[A-Za-z0-9_-]+`.
 */
const SESSION_URI_PAYLOAD = 'dsh-session:[A-Za-z0-9_-]+'

/**
 * One whole mention: `@[label](dsh-session:…)` with the grammar.ts label
 * escaping (`\` and `]` become `\\` / `\]`). The label alternation admits
 * any character except an unescaped `]`; mentions never span lines.
 */
const SESSION_MENTION_SOURCE = `@\\[(?:[^\\\\\\]\n]|\\\\.)+\\]\\(${SESSION_URI_PAYLOAD}\\)`

/**
 * Global matcher over a document slice; stateful lastIndex, so every use
 * either resets it or clones the regex (collectSessionChips resets).
 */
const SESSION_MENTION_RE = new RegExp(SESSION_MENTION_SOURCE, 'gu')

/** The URI tail of a mention, from the `](` to the closing paren. */
const SESSION_URI_TAIL_RE = new RegExp(`\\]\\(${SESSION_URI_PAYLOAD}\\)$`, 'u')

/** A resolved mention occurrence in document coordinates. */
export interface SessionChipRange {
  /** First document offset of the mention (the `@`). */
  from: number
  /** Past-the-end document offset of the mention. */
  to: number
  /** Document offset where the URI tail `](dsh-session:…)` starts. */
  uriFrom: number
}

/**
 * Collect every valid session mention in `text`, left to right, with its
 * document offsets. Overlapping is impossible by construction (mentions
 * cannot nest: the label admits no unescaped `]`, so an outer `@[…]` scan
 * never tunnels into an inner one). Incomplete syntax — an `@label` the
 * user is still typing, a missing closing paren or URI — matches nothing,
 * so partially typed mentions stay unstyled and do not flicker.
 */
export function collectSessionChips(text: string): SessionChipRange[] {
  const chips: SessionChipRange[] = []
  SESSION_MENTION_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = SESSION_MENTION_RE.exec(text)) !== null) {
    const from = match.index
    const to = from + match[0].length
    const tail = SESSION_URI_TAIL_RE.exec(match[0])
    if (tail === null) continue // Unreachable given the source, kept as a guard.
    chips.push({ from, to, uriFrom: to - tail[0].length })
  }
  return chips
}

/** The chip containing `pos`, or undefined (pos outside every mention). */
export function chipAround(chips: readonly SessionChipRange[], pos: number): SessionChipRange | undefined {
  return chips.find(({ from, to }) => pos >= from && pos <= to)
}

/** Mark class wrapping the whole mention: the chip shell. */
const chipMark = Decoration.mark({ class: 'cm-session-chip' })

/** Mark class on the URI tail: faded, smaller, so the label reads first. */
const uriMark = Decoration.mark({ class: 'cm-session-chip-uri' })

/**
 * The compact chip face: while the caret is inside the mention the whole
 * `@[label](uri)` text is replaced by this widget rendering just `@label`
 * (the label unescaped). A widget, not CSS hiding, because the replaced
 * range participates in atomic ranges and the DOM copy story stays simple:
 * selection copies read the document, never the widget.
 */
class ChipLabelWidget extends WidgetType {
  constructor(readonly label: string) { super() }
  override eq(other: this): boolean { return other.label === this.label }
  override toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-session-chip-label'
    span.textContent = `@${this.label}`
    return span
  }
  override ignoreEvent(): boolean { return false }
}

/** Per-chip decision: hide the URI tail? */
type HidePredicate = (chip: SessionChipRange) => boolean

/**
 * Build the decoration sets for one view. `decorations` carries the chip
 * mark plus either the faded-URI mark or the hiding widget per mention;
 * `atomics` marks every URI tail atomic (the same span in both states, so
 * cursor motion can never enter the URI interior — with the tail hidden it
 * would otherwise have nowhere to land).
 */
function buildChipDecorations(view: EditorView, hideIf: HidePredicate): { decorations: DecorationSet; atomics: DecorationSet } {
  const decorations = new RangeSetBuilder<Decoration>()
  const atomics = new RangeSetBuilder<Decoration>()
  for (const { from, to } of view.visibleRanges) {
    const text = view.state.doc.sliceString(from, to)
    SESSION_MENTION_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = SESSION_MENTION_RE.exec(text)) !== null) {
      const start = from + match.index
      const end = start + match[0].length
      const tail = SESSION_URI_TAIL_RE.exec(match[0])
      if (tail === null) continue
      const chip: SessionChipRange = { from: start, to: end, uriFrom: end - tail[0].length }
      if (hideIf(chip)) {
        const { label } = mentionPartsOf(match[0], chip.uriFrom)
        decorations.add(start, end, Decoration.replace({ widget: new ChipLabelWidget(label), block: false }))
        atomics.add(start, end, chipMark)
      } else {
        decorations.add(start, end, chipMark)
        decorations.add(chip.uriFrom, end, uriMark)
        atomics.add(chip.uriFrom, end, uriMark)
      }
    }
  }
  return { decorations: decorations.finish(), atomics: atomics.finish() }
}

/** The live plugin: recompute on every doc, selection or viewport change. */
class ChipViewState {
  decorations: DecorationSet
  atomics: DecorationSet

  constructor(view: EditorView) {
    const built = buildChipDecorations(view, chip => isCaretInside(view, chip))
    this.decorations = built.decorations
    this.atomics = built.atomics
  }

  update(update: ViewUpdate): void {
    if (update.docChanged || update.selectionSet || update.viewportChanged) {
      const built = buildChipDecorations(update.view, chip => isCaretInside(update.view, chip))
      this.decorations = built.decorations
      this.atomics = built.atomics
    }
  }
}
export const sessionChipPlugin = ViewPlugin.fromClass(ChipViewState, { decorations: p => p.decorations })

/** Whether the empty main selection's head sits inside the mention span. */
function isCaretInside(view: EditorView, chip: SessionChipRange): boolean {
  const main = view.state.selection.main
  return main.empty && main.head > chip.from && main.head <= chip.to
}

/**
 * Backspace landing on the URI side of a mention (caret at the chip end or,
 * transiently, inside the URI span) removes the whole mention in one
 * undoable step. A caret inside the label declines — ordinary label editing,
 * including breaking the mention, keeps stock behavior.
 */
export function backspaceAtChip(view: EditorView): boolean {
  const main = view.state.selection.main
  if (!main.empty) return false
  const text = view.state.doc.toString()
  const chip = chipAround(collectSessionChips(text), main.head)
  if (chip === undefined || main.head <= chip.uriFrom) return false
  view.dispatch({
    changes: { from: chip.from, to: chip.to },
    selection: { anchor: chip.from },
    scrollIntoView: true,
  })
  return true
}

/** Click-through options of the chip extension. */
export interface SessionChipOptions {
  /**
   * Activate the referenced session (jump/open in the GUI). Returns false
   * (or is absent) when navigation is impossible — the click then falls
   * through to stock caret placement.
   */
  readonly activate?: (sessionId: string) => boolean
}

/**
 * The chip hit area: the mark span in the visible state, the label widget's
 * span in the compact state (the widget replaces the mark there, so the
 * class differs).
 */
const CHIP_HIT_SELECTOR = '.cm-session-chip, .cm-session-chip-label'

/** Run one chip click: decode the mention's session and navigate. */
function chipClick(view: EditorView, pos: number, activate: (sessionId: string) => boolean): boolean {
  const text = view.state.doc.toString()
  const chip = chipAround(collectSessionChips(text), pos)
  if (chip === undefined) return false
  const mention = text.slice(chip.from, chip.to)
  // chip.uriFrom is document-relative; the mention-local offsets are the
  // same numbers shifted by chip.from.
  const uri = mention.slice(chip.uriFrom - chip.from + 2, mention.length - 1)
  const sessionId = decodeSessionReferenceUri(uri)
  if (sessionId === undefined) return false
  return activate(sessionId)
}

/**
 * The extension: session mentions render as chips in the editor surface,
 * collapse to `@label` while the caret is inside, keep the URI atomic, eat
 * the whole mention on a URI-side Backspace, and open the referenced session
 * on a plain chip click. Display-only — no document text, export, copy or
 * preview changes.
 */
export function sessionChipExtension(options: SessionChipOptions = {}): Extension {
  const atomicRanges = EditorView.atomicRanges.of(view => view.plugin(sessionChipPlugin)?.atomics ?? Decoration.none)
  const keymaps = Prec.high(keymap.of([{ key: 'Backspace', run: backspaceAtChip }]))
  const activate = options.activate
  const clicks = activate === undefined ? [] : [EditorView.domEventHandlers({
    mousedown(event, view): boolean {
      // Modified clicks keep the stock caret/selection behavior.
      if (event.button !== 0 || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false
      // Chip-area hit test on the event target: the whole chip is the
      // activation surface, everything else (plain text, the gaps between
      // chips) keeps the stock caret placement. Geometry is not consulted —
      // the DOM target is the truth of what the user pressed.
      const node = event.target
      if (!(node instanceof Element)) return false
      const hit = node.closest(CHIP_HIT_SELECTOR)
      if (hit === null || !view.dom.contains(hit)) return false
      let pos: number
      try {
        pos = view.posAtDOM(node, 0)
      } catch {
        return false
      }
      const handled = chipClick(view, pos, activate)
      if (handled) {
        event.preventDefault()
        event.stopPropagation()
      }
      return handled
    },
  })]
  return [sessionChipPlugin, atomicRanges, keymaps, ...clicks]
}
