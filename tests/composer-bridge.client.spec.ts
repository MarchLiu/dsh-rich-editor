// @vitest-environment jsdom
/**
 * Composer bridge (src/client/bridge.ts): the notebook's single write path
 * onto the host conversation facade. The load-bearing contract is receiver
 * binding — the round's live defect was a detached `const write =
 * input.setDraft; write(text)` call, which dropped `this` and crashed the
 * real shell ("Cannot set properties of undefined (setting
 * 'recallPosition')") so the composer never received the draft while
 * CodeMirror swallowed the error.
 */
import { describe, expect, it, vi } from 'vitest'
import { createComposerBridge, type ComposerInputFace } from '../src/client/bridge.ts'
import type { RichEditorDraftSnapshot } from '../src/client/composer-draft.ts'

/** A facade double whose setDraft is a real method reading `this`. */
class FakeInput implements ComposerInputFace {
  received: string | RichEditorDraftSnapshot | undefined
  receiverAtWrite: unknown
  readonly state = {
    getSnapshot: () => ({ draft: typeof this.received === 'string' ? this.received : '' }),
    subscribe: (fn: () => void) => {
      fn()
      return () => {}
    },
  }

  setDraft(value: string | RichEditorDraftSnapshot): void {
    // Records its receiver: a detached call arrives with `this === undefined`
    // (ES module strict mode) and crashes right here.
    this.receiverAtWrite = this
    this.received = value
  }
}

describe('createComposerBridge', () => {
  it('setDraft calls the facade as a bound method (receiver intact)', () => {
    const input = new FakeInput()
    const bridge = createComposerBridge('sess-1', () => ({ input }))
    bridge.setDraft('纯文本')
    expect(input.received).toBe('纯文本')
    // THE regression: a detached write lands with `this` undefined and dies
    // on its first field assignment.
    expect(input.receiverAtWrite).toBe(input)
  })

  it('setDraft passes the semantic snapshot through untouched', () => {
    const input = new FakeInput()
    const bridge = createComposerBridge('sess-1', () => ({ input }))
    const snapshot: RichEditorDraftSnapshot = {
      text: '前文 @[会话](dsh-session:abc) 后文',
      references: [{
        source: 'reference', ref: '@[会话](dsh-session:abc)', offset: 3, length: 22,
        label: '会话', appearance: 'session', clipboardText: '@[会话](dsh-session:abc)',
      }],
    }
    bridge.setDraft(snapshot)
    expect(input.received).toBe(snapshot)
    expect(input.receiverAtWrite).toBe(input)
  })

  it('setDraft is a no-op while the session scope is unresolved', () => {
    const bridge = createComposerBridge('sess-1', () => undefined)
    expect(() => bridge.setDraft('无宿主')).not.toThrow()
  })

  it('getDraft reads the facade draft; unresolved reads empty', () => {
    const input = new FakeInput()
    const resolved = createComposerBridge('sess-1', () => ({ input }))
    expect(resolved.getDraft()).toBe('')
    input.received = '已发布草稿'
    expect(resolved.getDraft()).toBe('已发布草稿')
    const unresolved = createComposerBridge('sess-1', () => undefined)
    expect(unresolved.getDraft()).toBe('')
  })

  it('subscribe rides the facade store; unresolved returns a no-op disposer', () => {
    const input = new FakeInput()
    const bridge = createComposerBridge('sess-1', () => ({ input }))
    const seen = vi.fn()
    const off = bridge.subscribe(seen)
    expect(seen).toHaveBeenCalledTimes(1) // the fake invokes on subscribe
    off()
    const unresolved = createComposerBridge('sess-1', () => undefined)
    expect(() => unresolved.subscribe(seen)()).not.toThrow()
  })

  it('pickFiles calls the hub opener as a method with the session id', () => {
    const calls: Array<{ hub: unknown; id: string }> = []
    const hub = {
      // A method so the receiver contract is observable.
      pickFiles(this: unknown, id: string): void { calls.push({ hub: this, id }) },
    }
    const bridge = createComposerBridge('sess-42', () => ({ input: new FakeInput(), hub }))
    expect(bridge.pickFiles()).toBe(true)
    expect(calls).toEqual([{ hub, id: 'sess-42' }])
  })

  it('pickFiles reports false without a hub face or without the opener', () => {
    const withoutHub = createComposerBridge('s', () => ({ input: new FakeInput() }))
    expect(withoutHub.pickFiles()).toBe(false)
    const withoutOpener = createComposerBridge('s', () => ({ input: new FakeInput(), hub: {} }))
    expect(withoutOpener.pickFiles()).toBe(false)
    const unresolved = createComposerBridge('s', () => undefined)
    expect(unresolved.pickFiles()).toBe(false)
  })
})
