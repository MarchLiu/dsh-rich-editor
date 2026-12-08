# Agent Note: A rich Markdown notebook as a composer-region plugin

Status: implemented

English | [中文](2026-08-16-rich-editor-notebook.zh.md)

## Problem

The shipped composer is a plain textarea owned by `dsh-client-ui-conversation`; its keyboard command face (`ComposerKeyboard`) is package-private by contract, so two capabilities were out of reach for any plugin: Codex-style list editing (Enter continues the item, empty item exits the list) and a richer Markdown editing surface (tables, LaTeX source). A plugin cannot intercept Enter in the default composer, and a `conversation.composer` chain takeover replaces the whole input area — losing the tool row, the model seat, and the draft machine — just to gain an editor.

## Decision

The new package `dsh-client-ui-rich-editor` contributes two entries to slots ui-conversation already owns, adding no new extension points:

- `conversation.input.left` — a tool-row circle toggle (the documented seat for a small always-visible control);
- `conversation.input.dock` — the editor card (the documented seat for content that carries prose).

Both registrations share one `createRichEditorStore()` handle; the slot engine scopes session stores by session id, so the engine — not the plugin — gives each session its own notebook draft, and closing the panel (a plain `return null` in the dock entry) keeps the textarea composer mounted and fully live below. This sidesteps the chain-takeover path entirely: chain selectors are pure functions of the owner currency (`interactions` + `session`), so a user-toggled takeover cannot be routed reactively through the chain without an owner change — the dock list slot needs nothing.

Submission resolves the session scope (`ctx.sessions.scope(id)`) and calls the scope-addressed `conversation.send(text)` — the same verb the plain composer's submit rides — so adjudication, queueing, and prompt-error reporting are identical. A rejected send surfaces on that session's input-machine notice channel (`conversation.input.for(actx).notify`) and the panel keeps its draft.

The editor is CodeMirror 6 over `@codemirror/lang-markdown` (a maintained dependency in place of hand-rolled undo/selection/paste): GFM-table-aware highlighting, native history, and a `Prec.highest` Enter keymap whose behavior lives in the pure `listEnterEdit(text, cursor)` (markdown.ts): non-empty item → insert `\n` + indent + marker (ordered incremented, checkbox reopened unchecked, mid-line caret splits the item); empty item → erase the marker line, returning to plain text; non-list line → decline and fall through. `Tab`/`Shift-Tab` retarget list depth through the same adapter (`listTabEdit` / `listUnindentEdit`): Tab indents the item one 2-space level; Shift-Tab strips one level (the caret clamps to the line start when it sat inside the removed whitespace); a top-level Shift-Tab exits the list by erasing marker and checkbox while keeping the text; non-list lines decline. `Mod-Enter` submits.

## Alternatives considered

**A `conversation.composer` chain-takeover entry.** Rejected for this feature: the chain currency carries only pending interactions and the session snapshot, so a user toggle has no reactive routing into the election; and an elected takeover hides the whole bar — tool row, model seat, attachments — forcing the plugin to reimplement composer chrome.

**Extending `ComposerKeyboard` with a public arbitration chain (the "option B" seam).** Rejected for now: it is the right seam only for plugins that must stay inside the native textarea; a notebook replaces the editing surface wholesale, which the dock slot already expresses without a new framework extension point.

**Hand-rolled textarea with keydown handling.** Rejected: CodeMirror deletes the owned surface (history, selection, paste, IME, accessibility) and its jsdom behavior is provable — the component specs drive real keydown events through it.

## Consequences

The toggle and the panel land as one more composer-region plugin (three registration surfaces: `tsconfig.client.json`, the web-app bundle's `cordis.patch.yml` row and `package.json` dep). The textarea composer keeps every existing behavior — `/` and `@` triggers, claims, attachments — untouched. The notebook's known gaps are recorded in its README: no trigger integration yet, no attachment intake, session-lifetime draft, and deferred ordered-list renumbering.

## Testing

`packages/client/ui-rich-editor/tests/`: the pure list logic (continuation, ordered increment and delimiter style, checkbox reset, mid-line split, empty-item exit, non-list declines, mid-document bounds); the store; the editor glue (mount/destroy, typed changes, Enter continuation and exit through real keydown events, plain-line newline, non-empty-selection decline, Mod-Enter submit); both components over real store instances; and a REAL-cordis composition bench (browser-plugin spec) covering registration shapes, the shared store handle identity, the three submit outcomes, and fiber-disposal HMR safety. Per-file coverage is 100% (one documented defensive `v8 ignore` on the always-mounted host ref). `test:gui` stays green (279 files, 3798 tests).

## Addendum: harness-wide shortcut commands (0.8.0, Windows feedback)

Status: implemented

### Problem

Windows users reported the notebook had no usable keyboard shortcuts. The audit found three gaps: the only chord anywhere was the hand-rolled `Cmd/Ctrl+Shift+E` panel toggle (a capture-phase document listener in `shortcut.ts`); no formatting action existed at all — bold, italic, code, lists, headings were mouse-free but chord-less; and the placeholder copy hard-coded "Cmd+Enter" even for Windows users. A plugin-invented keydown layer would have repeated the first mistake harder: private, unrebindable, invisible to the user.

### Decision

All chords are application commands in the harness-wide shortcut service (`ctx.shortcuts` from `@deepseek-ai/dsh-client-shortcuts`), reached through optional `ctx.inject(['shortcuts'], …)` so shortcut-less hosts degrade to mouse-only instead of failing activation. Registration alone delivers the entire settings surface — Settings → Shortcuts lists every command with default keycaps, conflict state, and a rebind/reset editor — so the plugin owns no settings UI. The hand-rolled listener is deleted; the toggle command click-proxies the real tool-row button (`resolveToggleClick`), which routes the flip through exactly the mouse path and its per-session store scoping.

Formatting commands resolve through the keyboard event's DOM target: `resolve` returns `pass` unless the target sits inside the notebook's own CodeMirror host (`data-richeditor-editor`), so desktop priority dispatch never hijacks the chord inside the plain composer. The edits themselves are pure `(text, selection) → edit` functions in `format.ts`, same testability contract as `markdown.ts`.

Default chords are constrained by three forces, verified in tests against the real `ShortcutRegistry` on all six runtime/platform pairs with the shell's own inventory replayed:

- The shell owns chords of its own: `primary+B` is the left sidebar (VSCode convention), `primary+alt+B`/`primary+shift+B` the right sidebar on desktop/web — bold cannot be classic anywhere, so it rides `primary+shift+B` on desktop and the three-modifier family in browsers.
- Web admission (`isWebBindingAllowed`) rejects single-primary chords at registration time, and Linux browsers reject almost every modified letter chord — `web:linux` ships unbound like the shell's own commands.
- Quit protection reserves `primary+KeyQ` outside desktop macOS/Windows, so blockquote keeps its Typora chord only there and ships unbound elsewhere rather than teaching a surprise.

Headings follow Microsoft Word (`Ctrl+Alt+1/2/3`) — the Windows-native convention; inline code follows Typora (`` primary+shift+` ``).

One integration subtlety: CodeMirror's stock keymap consumes keydowns before the window-level shortcut dispatcher, and two stock bindings collided with the formatting chords — `Mod-i` (selectParentSyntax) with italic, `Shift-Mod-k` (deleteLine) with code block. The editor drops exactly those two stock entries (`buildExtensions` filters `defaultKeymap`), so every formatting chord passes through to the registry — where user rebinding is honored — while all other CodeMirror defaults keep working. The trade is documented: selectParentSyntax loses its chord and deleteLine its default chord inside the notebook; a user who prefers the CodeMirror stock behavior rebinds the formatting commands elsewhere in Settings → Shortcuts. Rebinds colliding with *other* stock CodeMirror chords (`Mod-l`, `Mod-/`, …) remain shadowed — a known limitation of layering a window dispatcher over a widget keymap.

### Consequences

Users see and rebind every chord in one consistent settings page; rebinding persistence, conflict detection, and platform presentation are the platform's problem, not the plugin's. The placeholder copy reads `navigator.platform` and now names `Ctrl+Enter` for Windows users. Test coverage: pure formatting logic (25 cases), command registration shape and the static conflict inventory (9), and real-registry end-to-end registration plus dispatch on every runtime/platform pair (9). The three component suites that boot the full slot bench (`toggle-button`, `editor-panel`, `browser-plugin`) could not run in the working copy because the local harness checkout has moved to a newer layout than the project's 0.2.x baseline (pre-existing environmental failure, identical on pristine sources); they run in CI against the pinned checkout.
