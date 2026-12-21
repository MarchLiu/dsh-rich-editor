// @vitest-environment jsdom
/** Composer push path: notebook Markdown converts into the composer's
 * semantic draft snapshot so mentions ride out as real reference chips. */
import { describe, expect, it } from 'vitest'
import { collectSessionChips } from '../src/client/session-chip.ts'
import { composerDraftOf, mentionPartsOf, type RichEditorDraftSnapshot } from '../src/client/composer-draft.ts'
import { encodeSessionReferenceUri } from '../src/client/session-drop.ts'

function mention(label: string, sessionId = 'sess-1'): string {
  return `@[${label}](${encodeSessionReferenceUri(sessionId)})`
}

describe('composerDraftOf', () => {
  it('passes plain text through untouched', () => {
    const text = '普通草稿\n第二行'
    expect(composerDraftOf(text)).toBe(text)
  })

  it('builds a chip-bearing snapshot for one mention', () => {
    const text = `前 ${mention('标题引用')} 后`
    const draft = composerDraftOf(text)
    expect(typeof draft).toBe('object')
    const { text: draftText, references } = draft as RichEditorDraftSnapshot
    expect(draftText).toBe(text)
    expect(references).toHaveLength(1)
    const ref = references[0]
    expect(ref.source).toBe('reference')
    expect(ref.appearance).toBe('session')
    expect(ref.offset).toBe(2)
    expect(ref.clipboardText).toBe(mention('标题引用'))
    // Snapshot schema invariant: length === clipboardText.length and the
    // span slice equals the clipboard text.
    expect(ref.length).toBe(ref.clipboardText.length)
    expect(draftText.slice(ref.offset, ref.offset + ref.length)).toBe(ref.clipboardText)
    expect(ref.label).toBe('标题引用')
    expect(ref.sessionId).toBe('sess-1')
  })

  it('unescapes the grammar label escaping', () => {
    const text = `@[a\\]b\\\\c](${encodeSessionReferenceUri('s')})`
    const { references } = composerDraftOf(text) as RichEditorDraftSnapshot
    expect(references[0].label).toBe('a]b\\c')
  })

  it('orders several mentions as non-overlapping spans', () => {
    const text = `${mention('a')} 中 ${mention('b', 's2')}`
    const { references } = composerDraftOf(text) as RichEditorDraftSnapshot
    expect(references).toHaveLength(2)
    expect(references[0].sessionId).toBe('sess-1')
    expect(references[1].sessionId).toBe('s2')
    expect(references[0].offset + references[0].length).toBeLessThanOrEqual(references[1].offset)
    for (const ref of references) {
      expect(text.slice(ref.offset, ref.offset + ref.length)).toBe(ref.clipboardText)
    }
  })

  it('incomplete mentions keep the plain-text path', () => {
    expect(composerDraftOf('@[正在输入](dsh-session:')).toBe('@[正在输入](dsh-session:')
  })

  it('collectSessionChips agrees with the snapshot offsets', () => {
    const text = `x ${mention('标题')} y`
    const chips = collectSessionChips(text)
    const { references } = composerDraftOf(text) as RichEditorDraftSnapshot
    expect(references.map(r => [r.offset, r.offset + r.length]))
      .toEqual(chips.map(c => [c.from, c.to]))
  })
})

describe('mentionPartsOf', () => {
  it('splits label and URI at the tail boundary', () => {
    const m = mention('标题')
    const chip = collectSessionChips(m)[0]
    expect(mentionPartsOf(m, chip.uriFrom)).toEqual({ label: '标题', uri: encodeSessionReferenceUri('sess-1') })
  })
})
