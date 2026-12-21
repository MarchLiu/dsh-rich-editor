/**
 * Rich Markdown notebook plugin, browser half: a tool-row toggle
 * (`conversation.input.left`) plus the editor card in the composer context
 * stack (`conversation.input.dock`). Both entries share one per-session
 * store, so the draft survives close/reopen and surface remounts. The panel
 * submits through the scope-addressed conversation service — the same send
 * path the plain composer's submit rides — and keeps the regular composer
 * fully live below it. Copy rides the standard locale seat.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls the Session Controller service merge (ctx.sessions).
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: pulls the renderer-owned slot registry merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the ui-conversation SlotMap merge (the input.left /
// input.dock entries) and the cordis Context merge (ctx.conversation).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the shortcut service's Context merge (ctx.shortcuts).
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import { EditorPanel } from './EditorPanel.tsx'
import { RichEditorToggle } from './ToggleButton.tsx'
import { en, zh, type RichEditorKey } from './locales.ts'
import type { RichEditorComposerBridge, RichEditorInjected, RichEditorToggleInjected } from './slots.ts'
import { createComposerBridge, type ComposerInputFace } from './bridge.ts'
import { createRichEditorStore } from './store.ts'
import { COMMAND_IDS, notebookKeysOf, registerNotebookCommands } from './shortcuts.ts'

export type { RichEditorComposerBridge, RichEditorInjected } from './slots.ts'
export { createComposerBridge, type ComposerBridgeResolvers, type ComposerInputFace } from './bridge.ts'
export { createRichEditorStore } from './store.ts'
export type { RichEditorKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The notebook editor's copy. */
    richeditor: RichEditorKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'richeditor'

/** Required services: the slot registry, copy, session scope resolution, and the send path. */
export const inject = ['slots', 'locale', 'sessions', 'conversation']

/**
 * Client plugin body: dictionaries plus the two composer-region entries
 * sharing one store handle.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-rich-editor: dictionaries')

  // One handle across both registrations: the engine scopes session stores
  // by session id, so the toggle and the panel always see the same draft.
  const store = createRichEditorStore()

  /** Session-scoped send: resolve the session's context, then its conversation service. */
  const submit = async (sessionId: SessionId, text: string): Promise<boolean> => {
    const actx = ctx.sessions.scope(sessionId)
    const conversation = actx?.get('conversation')
    if (actx === undefined || conversation === undefined) return false
    const input = conversation.input.for(actx)

    /**
     * Attachment path: when the native composer holds pending attachments
     * (images), the notebook text must ride out with them as ONE submission
     * instead of a bare text send. The conversation controller's
     * `sendSession(session, text, attachmentIds, mode)` is the exact primitive the
     * composer's own default sink uses; it is public at runtime but absent
     * from the narrow `IConversation` face, so feature-detect before use.
     */
    // Called with an explicit receiver: `sendSession` reads `this.draftImages`,
    // so a detached call (`const fn = conversation.sendSession; fn(...)`) makes
    // `this` undefined and crashes ("reading 'draftImages'"). The same cordis
    // proxy rule noted for `sessionOf` below applies here.
    const sendSession = (conversation as unknown as {
      sendSession?: (
        session: unknown,
        text: string,
        attachmentIds: readonly unknown[],
        mode: 'queue',
        signal?: AbortSignal,
      ) => Promise<{ kind: 'success' | 'error'; text?: string }>
    }).sendSession
    // Feature-detect through method-call syntax: `ctx.sessions` is a cordis
    // traceable service proxy, so detaching `sessionOf` (const fn =
    // ctx.sessions.sessionOf; fn(...)) drops its `this` and crashes inside
    // the controller (`this.scopes` of undefined). Called as a method the
    // proxy binds the shadow receiver and the call resolves normally; hosts
    // without the face (and the test fake) degrade to the plain send.
    const sessionsFace = ctx.sessions as unknown as {
      sessionOf?: (actx: unknown) => unknown
    }
    // Older hosts (and the test fake) expose only the plain send face; the
    // snapshot's attachmentIds default to none there.
    const attachmentIds = input.state.getSnapshot().attachmentIds ?? []
    const session = attachmentIds.length > 0 && typeof sessionsFace.sessionOf === 'function'
      ? sessionsFace.sessionOf(actx)
      : undefined
    if (attachmentIds.length > 0 && typeof sendSession === 'function' && session !== undefined) {
      try {
        const outcome = await sendSession.call(conversation, session, text, attachmentIds, 'queue')
        if (outcome.kind !== 'success') {
          if (outcome.text !== undefined) input.notify('error', outcome.text)
          return false
        }
      } catch (error: unknown) {
        input.notify('error', error instanceof Error ? error.message : String(error))
        return false
      }
      // Success: drop the sent ids from the composer rail (the byte payloads
      // were released by sendSession's own retirement flow). The draft text
      // clears through the panel's mirror path, exactly like a text-only send.
      for (const id of attachmentIds) input.removeAttachment(id)
      return true
    }

    try {
      await conversation.send(text)
      return true
    } catch (error: unknown) {
      input.notify('error', error instanceof Error ? error.message : String(error))
      return false
    }
  }

  // Lazy per-call resolution: the session scope may not be queryable yet at
  // inject time, and a missed resolution degrades to a no-op bridge rather
  // than a broken panel. The bridge itself lives in bridge.ts (unit-tested
  // against receiver binding — a detached facade call crashes the shell).
  const composerFor = (sessionId: SessionId): RichEditorComposerBridge =>
    createComposerBridge(sessionId, () => {
      const actx = ctx.sessions.scope(sessionId)
      const conversation = actx?.get('conversation')
      if (actx === undefined || conversation === undefined) return undefined
      return {
        // The runtime facade accepts the semantic snapshot (facade.ts types
        // the parameter as DraftInput); the published `SessionInput` face
        // names only the string case, hence the structural cast. The bridge
        // keeps method-call syntax on this receiver — the defect this round
        // fixed was exactly the detached variant of this call.
        input: conversation.input.for(actx) as unknown as ComposerInputFace,
        // The file-picker opener lives on the runtime InputHub
        // (`pickFiles(id)`, which routes into the mounted composer's bound
        // file intake) but is absent from the narrow `SessionInputResolver`
        // type face — the same runtime-only shape as `sendSession` above,
        // so the bridge feature-detects before use.
        hub: conversation.input as unknown as { pickFiles?: (id: string) => void },
      }
    })

  /**
   * Session navigation for chip clicks and preview session links: the
   * ui-workspace plugin's `uiWorkspace.openSession` — the same face the
   * workspace browser's row clicks ride. Feature-detected on both the
   * service and the method (hosts without ui-workspace degrade), and
   * pre-checked against the sessions list snapshot so an unknown id (the
   * referenced session deleted or inaccessible) keeps the plain click
   * behavior instead of surfacing a navigation error.
   */
  const openSession = (sessionId: string): boolean => {
    const face = (ctx as unknown as {
      uiWorkspace?: { openSession?: (target: unknown) => void }
    }).uiWorkspace
    if (typeof face?.openSession !== 'function') return false
    const listFace = (ctx.sessions as unknown as {
      list?: { getSnapshot?: () => { byId?: Record<string, unknown> } }
    }).list
    const listed = listFace?.getSnapshot?.().byId
    if (listed !== undefined && !(sessionId in listed)) return false
    try {
      face.openSession(sessionId)
      return true
    } catch {
      return false
    }
  }

  /**
   * Application commands: the panel toggle plus the formatting table ride
   * the harness-wide shortcut service, which delivers the Settings →
   * Shortcuts surface (defaults display, rebinding, reset) for free. The
   * service is part of every standard web/desktop shell but declared
   * optional through ctx.inject: a host without it degrades to mouse-only
   * operation instead of failing activation.
   */
  // Late-bound catalog access behind STABLE indirections: useSyncExternalStore
  // resubscribes whenever the subscribe function's identity changes, so the
  // toggle receives fixed closures while the targets hot-swap when the
  // optional shortcuts injection installs.
  const catalogAccess = {
    keys: [] as readonly string[],
    subscribe: undefined as undefined | ((listener: () => void) => () => void),
  }
  const shortcutKeys = (): readonly string[] => catalogAccess.keys
  const subscribeShortcuts = (listener: () => void): (() => void) => catalogAccess.subscribe?.(listener) ?? (() => {})
  ctx.inject(['shortcuts'], (scope) => {
    const t = ctx.locale.bind(NS)
    scope.effect(() => registerNotebookCommands(scope.shortcuts, key => t(key as Parameters<typeof t>[0])), 'ui-rich-editor: shortcuts')
    const refresh = (): void => {
      catalogAccess.keys = notebookKeysOf(scope.shortcuts.catalog.getSnapshot(), COMMAND_IDS.toggle)
    }
    refresh()
    // The indirection reads through the same subscription the component
    // installs; the store copy is refreshed here because the catalog may
    // already hold the effective rows before the first toggle renders.
    catalogAccess.subscribe = listener => scope.shortcuts.catalog.subscribe(() => {
      refresh()
      listener()
    })
  })

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register(
    {
      name: 'conversation.input.left', id: 'rich-editor', store, locale: NS,
      // Late-bound through the closure: the optional shortcuts injection may
      // install the catalog access after this register call runs.
      inject: (): RichEditorToggleInjected => ({
        shortcutKeys: () => shortcutKeys(),
        subscribeShortcuts: listener => subscribeShortcuts(listener),
      }),
    },
    RichEditorToggle,
  ))

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'rich-editor',
    order: 20,
    store,
    locale: NS,
    inject: (sessionId): RichEditorInjected => ({
      submit: text => submit(sessionId, text),
      composer: composerFor(sessionId),
      // The notebook's own session: drops of THIS session are self
      // references (the host rejects them at send; ui-reference never
      // offers the own composer as a drop target) and are declined.
      ownSessionId: sessionId,
      // Session-title source for the drop label backfill: the sessions
      // controller's list snapshot (the same rows ui-reference's @ menu and
      // drop path read). Feature-detected through optional chaining — a
      // host without the list face degrades to the placeholder label.
      resolveSessionTitle: (id): string | undefined => {
        const listFace = (ctx.sessions as unknown as {
          list?: { getSnapshot?: () => { byId?: Record<string, { title?: unknown }> } }
        }).list
        const title = listFace?.getSnapshot?.().byId?.[id]?.title
        return typeof title === 'string' && title !== '' ? title : undefined
      },
      openSession,
    }),
  }, EditorPanel))
}
