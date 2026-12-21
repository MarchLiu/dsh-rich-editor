/**
 * The notebook editor card: the `conversation.input.dock` entry. Closed it
 * renders nothing (an absent dock row costs no layout); open it mounts one
 * CodeMirror editor whose document lives in the shared per-session store,
 * so closing and reopening keeps the draft. The native composer and the
 * notebook stay live-mirrored while the panel is open: opening adopts the
 * native draft (or pushes the kept notebook draft down when the composer is
 * empty), every edit on either surface flows to the other through the
 * composer bridge, and closing leaves the final text in the native editor.
 * Submission goes through the injected conversation send verb and clears
 * both surfaces; the plain composer stays live below.
 */
import { useEffect, useRef, useState } from 'react'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the ui-conversation SlotMap merge (the input.dock entry).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import clsx from 'clsx'
import { IconPaperclipOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { composerDraftOf } from './composer-draft.ts'
import { createMarkdownEditor, type MarkdownEditorHandle } from './editor.ts'
import { caretOffsetIn, setCaretAt } from './caret.ts'
import { handleSessionLinkClick, renderMarkdown } from './preview.ts'
import type { RichEditorComposerBridge, RichEditorInjected } from './slots.ts'
import { EDITOR_HOST_ATTR } from './shortcuts.ts'
import type { createRichEditorStore } from './store.ts'
import css from './EditorPanel.module.css'

/** Full panel props: dock runtime share & shared store seat & injected verbs & locale seat. */
export type EditorPanelProps =
  PropsRuntime<'conversation.input.dock'>
  & PropsStore<ReturnType<typeof createRichEditorStore>>
  & RichEditorInjected
  & PropsLocale<'richeditor'>

/** Dock adapter: closed renders nothing; open mounts the editor card. */
export function EditorPanel({ useStore, actions, submit, composer, resolveSessionTitle, ownSessionId, t }: EditorPanelProps) {
  const open = useStore(s => s.open)
  if (!open) return null
  return (
    <EditorCard
      useStore={useStore}
      actions={actions}
      submit={submit}
      composer={composer}
      resolveSessionTitle={resolveSessionTitle}
      ownSessionId={ownSessionId}
      t={t}
    />
  )
}

type EditorCardProps = Omit<EditorPanelProps, keyof PropsRuntime<'conversation.input.dock'>>

/**
 * Push the notebook's text into the native composer unless both surfaces
 * already agree (the equality guard breaks the sync echo loop).
 *
 * Session mentions ride the semantic snapshot form: the composer restores
 * them as real reference chips instead of bare mention text, while its
 * published draft projection expands the chips back to the same mention
 * text — the mirror equality guards are unaffected.
 *
 * Focus guard: the native composer's draft write is a Lexical update that
 * ends in `selectEnd()`, which moves the DOM selection into the composer's
 * contenteditable. The selection lands asynchronously, so every mirrored
 * keystroke — Enter and IME commits included — steals keyboard focus from
 * the notebook right after the edit, and the next Enter then submits from
 * the plain composer. When the keystroke started inside the notebook, focus
 * is restored to the CodeMirror view immediately and again on the next
 * animation frame (after Lexical's selectionchange has landed).
 */
/**
 * Push the notebook's text into the native composer unless both surfaces
 * already agree (the equality guard breaks the sync echo loop).
 *
 * Session mentions ride the semantic snapshot form: the composer restores
 * them as real reference chips instead of bare mention text, while its
 * published draft projection expands the chips back to the same mention
 * text — the mirror equality guards are unaffected.
 *
 * @returns whether the two surfaces agree now: the text was already in the
 * composer, or the write landed. A throwing native write keeps the notebook
 * text and reports false — the caller decides what a diverged surface means
 * (mirror: keep going; close: stay open so the draft is not stranded behind
 * a stale native draft the next open would adopt over it).
 */
function pushToComposer(composer: RichEditorComposerBridge, text: string): boolean {
  if (composer.getDraft() === text) return true
  try {
    composer.setDraft(composerDraftOf(text))
    return true
  } catch (error: unknown) {
    // The native write must never take the notebook down (CodeMirror
    // swallows update-listener errors, but the surfaces would silently
    // diverge). Keep the notebook text, say so once on the console.
    console.warn('[rich-editor] composer draft push failed; notebook text kept', error)
    return false
  }
}

/** The mounted editor card: one CodeMirror instance per open, draft in the store. */
function EditorCard({ useStore, actions, submit, composer, resolveSessionTitle, ownSessionId, openSession, t }: EditorCardProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<MarkdownEditorHandle | null>(null)
  // The live draft mirror for event handlers (the store write rides the
  // editor's change listener; handlers must not wait a render round).
  const textRef = useRef(useStore(s => s.text))
  const [submitting, setSubmitting] = useState(false)
  // Surface switch: the CodeMirror editor keeps mounting (state preserved)
  // while hidden, so toggling to preview and back never drops draft or caret.
  // `split` keeps both surfaces visible side by side, preview mirroring the
  // draft as it is typed.
  const [mode, setMode] = useState<'edit' | 'preview' | 'split'>('edit')
  /** Transient footer notice (self-reference drop feedback); timer-cleared. */
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number | null>(null)
  // Surface-switch focus tracking: returning to an editing layout re-focuses
  // the CodeMirror view, whose state selection never moved, so the caret is
  // exactly where the typist left it before switching to preview.
  const prevMode = useRef(mode)
  // Store-seat mirror of the draft: both editing paths write actions.setText,
  // so a store subscription re-renders the preview even when the keystrokes
  // land in the hidden editor or the native composer.
  const draft = useStore(s => s.text)

  // Tab switches land in an effect, not the click handler: focus() on an
  // element that is still `hidden` (preview round-trip) is a no-op, and the
  // hidden attribute only clears after React re-renders this state change.
  useEffect(() => {
    if (prevMode.current === mode) return
    prevMode.current = mode
    if (mode !== 'preview') editorRef.current?.focus()
  }, [mode])

  // The notice timer must not fire after unmount (a state update on a dead
  // panel is only a React warning, but the handle is cheap to clean up).
  useEffect(() => () => {
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current)
  }, [])

  /** Show the footer notice for a few seconds (one timer at a time). */
  const showNotice = (message: string): void => {
    setNotice(message)
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => { setNotice(null) }, 4000)
  }

  const doSubmit = async (): Promise<void> => {
    const text = textRef.current
    if (text.trim() === '') return
    setSubmitting(true)
    // try/finally: a rejected injected verb must never strand the panel in
    // the submitting state (both footer buttons disabled forever).
    let ok = false
    try {
      ok = await submit(text)
    } catch {
      ok = false
    } finally {
      setSubmitting(false)
    }
    if (!ok) return
    textRef.current = ''
    // Clearing the editor document fires onChange, which mirrors the empty
    // draft into the native composer on the same path as every other edit.
    editorRef.current?.setText('')
    actions.setText('')
    actions.setOpen(false)
  }
  // The editor's Mod-Enter keymap is bound once at mount; route it to the
  // latest submit closure through a ref.
  const submitRef = useRef(doSubmit)
  submitRef.current = doSubmit

  /**
   * Put keyboard focus back into the notebook editor when it has been
   * pulled away by the composer's mirrored-draft write (see pushToComposer).
   * Checked synchronously and once more on the next animation frame, because
   * Lexical's selection steal lands via a later selectionchange event.
   */
  const restoreFocus = (): void => {
    const steal = (): void => {
      const host = hostRef.current
      if (host !== null && !host.contains(document.activeElement)) editorRef.current?.focus()
    }
    steal()
    // Two chained frames: Lexical's selection steal can land one frame after
    // the dispatch that queued it, so a single rAF is not always enough.
    window.requestAnimationFrame(() => {
      steal()
      window.requestAnimationFrame(steal)
    })
  }

  /**
   * Move keyboard focus into the native composer's contenteditable (the
   * main edit area). Both surfaces live under the same composer seat, so
   * the query scopes from the panel host and never crosses sessions.
   * Takes the host explicitly: on unmount React nulls the ref before the
   * cleanup runs, so the effect passes its captured element instead.
   */
  const focusNativeComposer = (input: HTMLElement | null): void => {
    if (input !== null && input.isConnected) input.focus({ preventScroll: true })
  }

  /** Mirror one notebook edit into the native composer, keeping notebook focus. */
  const mirror = (text: string): void => {
    const host = hostRef.current
    const hadFocus = host !== null && host.contains(document.activeElement)
    pushToComposer(composer, text)
    if (hadFocus) restoreFocus()
  }

  /** Close the panel, leaving the final notebook text in the native editor. */
  const close = (): void => {
    // A failed push keeps the notebook open: closing would hand the surface
    // to a stale native draft, and the next open's adoption would replace
    // the notebook text with it — a silent loss. The draft stays visible
    // (and submittable) here instead.
    if (!pushToComposer(composer, textRef.current)) return
    actions.setOpen(false)
  }

  /** Preview click routing: session links jump; everything else falls through. */
  const onPreviewClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!handleSessionLinkClick(event.nativeEvent, id => openSession?.(id) === true)) return
    event.preventDefault()
  }

  useEffect(() => {
    const host = hostRef.current
    /* v8 ignore next -- defensive: the editor host div renders unconditionally, so the mount effect always finds it. */
    if (host === null) return
    // Capture the native composer's contenteditable before any handshake
    // write: the caret offset read now is the position the typist is coming
    // from, and both surfaces hold the same text at this moment, so the
    // offset transfers 1:1 into the CodeMirror document.
    const composerInputEl =
      host.closest('[data-composer-seat]')?.querySelector('[data-composer-input]')
    const composerInput = composerInputEl instanceof HTMLElement ? composerInputEl : null
    const openCaret = composerInput === null ? -1 : caretOffsetIn(composerInput)
    // Open handshake: a non-empty native draft wins (opening the notebook
    // adopts what the composer already holds); an empty composer instead
    // receives the notebook's kept draft, so both surfaces start equal.
    const native = composer.getDraft()
    if (native !== '') {
      textRef.current = native
      actions.setText(native)
    } else {
      pushToComposer(composer, textRef.current)
    }
    const editor = createMarkdownEditor(host, {
      initial: textRef.current,
      // Platform copy: the submit chord is Mod-Enter, which CodeMirror
      // resolves against navigator.platform (Cmd on macOS, Ctrl elsewhere)
      // — the pre-shortcut-service copy hard-coded Cmd even for Windows
      // users. The same read mirrors CM's resolution here.
      placeholder: t('panel.placeholder', {
        modEnter: /mac/i.test(window.navigator.platform) ? 'Cmd+Enter' : 'Ctrl+Enter',
      }),
      ariaLabel: t('panel.editorAria'),
      sessionRefLabel: t('panel.sessionRef'),
      resolveSessionTitle,
      ownSessionId,
      onSelfDrop: () => { showNotice(t('panel.selfReference')) },
      onChange: (text) => {
        textRef.current = text
        actions.setText(text)
        mirror(text)
      },
      onSubmit: () => { void submitRef.current() },
      openSession,
    })
    editorRef.current = editor
    // Native → notebook: the composer's InputState store fires on every
    // machine dispatch; the equality guard absorbs our own echoes, and the
    // minimal-splice apply keeps the notebook caret when it sits outside
    // the externally edited range.
    const unsubscribe = composer.subscribe(() => {
      const draft = composer.getDraft()
      if (draft === textRef.current) return
      textRef.current = draft
      actions.setText(draft)
      editorRef.current?.applyExternal(draft)
    })
    editor.focus()
    // Caret tracking on open: when the composer held a caret (mid-draft, not
    // a fresh toggle from an empty box), park the notebook caret at the same
    // text offset instead of the fresh state's position 0. focusAt clamps to
    // the document length, covering any length drift from the handshake.
    if (openCaret >= 0) editor.focusAt(openCaret)
    // The handshake above may have written the draft into the composer;
    // its async selection steal would land after this focus(), so guard it.
    restoreFocus()
    return () => {
      unsubscribe()
      // Caret tracking on close: read the notebook caret while the view is
      // still alive, then hand it back to the composer after its focus
      // handoff — the mirrored draft is the same text, so the offset moves
      // 1:1; setCaretAt clamps across any drift.
      const closeCaret = editor.caret()
      editor.destroy()
      editorRef.current = null
      // Close handoff (toggle button, close button, submit): the notebook is
      // gone, so keyboard focus returns to the native composer below. The
      // immediate call loses to the same-commit removal of the focused
      // CodeMirror content (the browser resets activeElement to body), so
      // retry on the next frame, after the panel's DOM has been dropped.
      const handoff = (): void => {
        focusNativeComposer(composerInput)
        if (composerInput !== null && closeCaret >= 0) setCaretAt(composerInput, closeCaret)
      }
      handoff()
      window.requestAnimationFrame(handoff)
    }
    // Mount-once per open: the store holds the draft across re-renders, the
    // editor writes it; copy is fixed for the session's locale at mount.
  }, [])

  return (
    <div className={css.dock}>
      <div className={css.card}>
        <div className={css.tabs} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'edit'}
            className={clsx(css.tab, mode === 'edit' && css.tabActive)}
            onClick={() => { setMode('edit') }}
          >
            {t('panel.edit')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'preview'}
            className={clsx(css.tab, mode === 'preview' && css.tabActive)}
            onClick={() => { setMode('preview') }}
          >
            {t('panel.preview')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'split'}
            className={clsx(css.tab, mode === 'split' && css.tabActive)}
            onClick={() => { setMode('split') }}
          >
            {t('panel.split')}
          </button>
        </div>
        {/* Hidden, not unmounted: CodeMirror state (undo history, caret)
            survives a preview round-trip; in split mode it stays visible as
            the left column. */}
        <div className={mode === 'split' ? css.splitRow : undefined}>
          <div
            ref={hostRef}
            {...{ [EDITOR_HOST_ATTR]: '' }}
            className={clsx(css.editorHost, mode === 'split' && css.editorSplit)}
            hidden={mode === 'preview'}
          />
          {mode !== 'edit' && (
            <div
              className={clsx(css.previewHost, mode === 'split' && css.previewSplit)}
              aria-label={t('panel.previewAria')}
              onClick={onPreviewClick}
              /* Content passed through DOMPurify in renderMarkdown; no raw
                  draft HTML ever reaches the DOM unsanitized. */
              dangerouslySetInnerHTML={{ __html: renderMarkdown(draft) }}
            />
          )}
        </div>
        <div className={css.footer}>
          {notice !== null && <span className={css.notice} role="status">{notice}</span>}
          {/* Paperclip: opens the native composer's file picker. Picked files
              become composer-rail attachment chips, so the next notebook
              submit rides them out as one submission. */}
          <button
            type="button"
            className={css.iconButton}
            disabled={submitting}
            onClick={() => { composer.pickFiles() }}
            aria-label={t('panel.attach')}
            title={t('panel.attach')}
          >
            <IconPaperclipOutlineMedium size={16} />
          </button>
          <button
            type="button"
            className={clsx(css.button, css.secondary)}
            disabled={submitting}
            onClick={close}
            aria-label={t('panel.close')}
          >
            {t('panel.close')}
          </button>
          <button
            type="button"
            className={clsx(css.button, css.primary)}
            disabled={submitting}
            onClick={() => { void doSubmit() }}
            aria-label={t('panel.submitAria')}
          >
            {t('panel.submit')}
          </button>
        </div>
      </div>
    </div>
  )
}
