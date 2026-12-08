# @mars.liu/dsh-rich-editor

[English](README.md) | 中文

![打开 Markdown 笔记本后的输入区](docs/img/notebook-panel.png)

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的第三方 Web 插件：输入区的富 Markdown 笔记本。浏览器半边向 `dsh-client-ui-conversation` 拥有的输入区贡献两个条目：工具行开关（`conversation.input.left`）与输入区上下文栈中的编辑卡片（`conversation.input.dock`）。两个条目共享同一个按会话作用域的 store 句柄，因此进行中的草稿在关闭/重开面板、表面重挂载后仍然保留；引擎按会话 id 切分 session store，每个会话各有自己的笔记本。

编辑器是运行 Markdown 语言扩展的 CodeMirror 6 实例：草稿语法高亮（含 GFM 表格）、原生 undo/redo 与选区，以及 Codex 风格的 Enter 列表编辑——在非空列表项上按 Enter 打开下一项（有序标记 `1.` → `2.` 递增，复选项重新变为未勾选，缩进保留，光标在行中时拆分该项），在空列表项上按 Enter 删除标记、回到普通文本编辑。非列表行的 Enter 落回普通换行。Tab 与 Shift-Tab 调整列表深度：列表项上按 Tab 缩进一级、按 Shift-Tab 升一级，最上一级列表项上按 Shift-Tab 退出列表（去掉标记与复选框、保留文字）；非列表行上两者均放行编辑器默认行为。`Mod+Enter` 提交。

卡片顶边有一对**编辑 / 预览**标签。预览通过 `marked` 实时渲染草稿，并经 DOMPurify 消毒后才接触 DOM——它只是格式化 Markdown（GFM 表格、任务列表、围栏代码、引用块）的只读视图，绝不改动提交内容：草稿文本原样走发送通道。切到预览时 CodeMirror 宿主只是隐藏而非卸载，undo 历史与光标在往返后原样保留。

![Enter 列表编辑：打开下一项、复选框重置、空项去标记](docs/img/enter-list-editing.png)

提交走按作用域寻址的 `conversation` 服务的 `send` 动词——与普通输入框的提交同一条路径——因此裁决、排队与 prompt 错误报告的行为与手打 prompt 完全一致。发送失败时会话的 composer 通知通道会浮现错误，草稿保留在面板中。

笔记本与原生输入框是同一份草稿的两个编辑面：打开面板时，原生编辑区已有的内容进入笔记本（原生为空时则把笔记本保留的草稿推下去）；面板打开期间，任一侧的每次编辑都实时镜像到另一侧——笔记本经会话 input facade 的 `setDraft` 单一写路径写入原生草稿，原生侧则订阅 facade 的 InputState store，以最小差异替换回流笔记本（相等即不写的守卫阻断回环，也保住编辑面外的光标）；关闭面板时最终文本留在原生编辑区，成功提交则同时清空两侧。

![组件关系：两个输入区插槽、一个会话 store、一个 send 动词](docs/img/architecture.png)

## 安装

```sh
dsh plugin --profile web add @mars.liu/dsh-rich-editor
```

包自带 bundle patch（`cordis.patch.yml` 添加 `ui-rich-editor` 行）；手动编排 profile 时把本 bundle 列进 `dsh.profile.bundles`。从源码构建：

```sh
pnpm install && pnpm run build && pnpm test
```

要求 dsh 家族 `^0.1.2-alpha.5`（已发布到 npm；0.1.2 线移除了 `dsh-client-runtime` / `dsh-client-web-react`，其 API 现由 `dsh-client-store`、`dsh-client-ui-renderer`、`dsh-api-session-controller`、`dsh-session` 提供），以及挂载了 `dsh-client-ui-conversation` 的 dsh web 组合。

### ⚠️ 兼容性提示（在 0.1.5-rc.x 上安装前必读）

安装本插件会重新解析 profile 的共享 `@deepseek-ai/*` 依赖树。在 DSH `0.1.5-rc.1` / `0.1.5-rc.2` 上，这可能把 profile 落到**同一版本线里两个互不兼容的 `@deepseek-ai/*` 构建**——核心入口 `dsh-api-session-controller` 可能因此无法从 `dsh-attachment` 导入，导致 `dsh web` 完全无法启动（[#4](https://github.com/MarchLiu/dsh-rich-editor/issues/4)）。

- **首次安装请先用独立 profile**（例如临时建一个 `web-test` profile），不要直接在日用 profile 上试。
- **禁用插件不等于回滚。** 损坏发生在 `node_modules` 里已解析的包版本上，而不是插件清单里；切换插件条目或安全模式都不会重写这些版本，只有 pnpm 级操作才会重新解析依赖树。
- **恢复方法**：移除本包即可重新解析依赖树，立即恢复一致的包组合：

```sh
dsh plugin --profile web remove @mars.liu/dsh-rich-editor
dsh web   # 正常启动
```

本项目暂时不 pin `@deepseek-ai/*` 版本范围（pin 会与同 profile 里的其他插件互相冲突）。替代做法是：**每次发布前，对 npm 上当前 `latest` 标签起（含）往前的最近 5 个已发布版本做一轮可用性冒烟测试**，并在 README 标明该次发布验证过的兼容范围。若你安装的版本落在范围之外，首次安装请优先使用独立 profile。

### 开发说明

npm 上的 `0.0.1-rc.1` dsh 快照只发布了浏览器 loader bundle——node 半边几乎无导出，且若干改名前的依赖名（`dsh-compact`、`dsh-user-interaction`、`dsh-type-meta`、`dsh-client-ui-slash`）从未发布。本仓库用两个手段绕开：

- `package.json > overrides` 把缺失名指向 `vendor/stubs/` 下的空 stub（本插件的任何代码路径都不 import 它们）；
- `vitest.config.ts` 通过本地 harness checkout 的 `tsconfig.base.json` 中的 `paths` 映射解析全部 `@deepseek-ai/*` 说明符（`DSH_CHECKOUT` 环境变量，默认 `../deepseek-harness`），并 inline 全部 `@deepseek-ai/dsh-client-*` 包——与 dsh 树内测试获取 client API 的方式一致。

待 dsh 家族重新发布完整可安装的闭包后，移除这两个绕行。

## 键盘快捷键

所有快捷键都是注册进 harness 全局快捷键服务的应用命令：**设置 → 快捷键** 页面会列出每一条命令的默认键位、冲突状态，并提供改绑/重置编辑器——本插件不再自造设置界面。格式化命令只在笔记本编辑器持有按键焦点时触发；同一个组合键在普通输入框（或任何其他地方）中原样放行，不会被劫持。

| 命令 | Windows / Linux 桌面端 | macOS 桌面端 | 浏览器（macOS / Windows） |
|---|---|---|---|
| 切换笔记本 | `Ctrl+Shift+E` | `Cmd+Shift+E` | `Ctrl+Shift+E` / `Cmd+Shift+E` |
| 加粗 | `Ctrl+Shift+B` | `Cmd+Shift+B` | `Ctrl+Alt+Shift+B` / `Cmd+Alt+Shift+B` |
| 斜体 | `Ctrl+I` | `Cmd+I` | `Ctrl+Shift+I` / `Cmd+Shift+I` |
| 行内代码 | `` Ctrl+Shift+` `` | `` Cmd+Shift+` `` | `` Ctrl+Shift+` `` / `` Cmd+Shift+` `` |
| 代码块 | `Ctrl+Shift+K` | `Cmd+Shift+K` | 相同 |
| 无序列表 | `Ctrl+Shift+U` | `Cmd+Shift+U` | 相同 |
| 有序列表 | `Ctrl+Shift+O` | `Cmd+Shift+O` | `Ctrl+Alt+Shift+O` / `Cmd+Alt+Shift+O` |
| 引用 | `Ctrl+Shift+Q` | `Cmd+Shift+Q` | —（默认未绑定） |
| 一/二/三级标题 | `Ctrl+Alt+1/2/3` | `Cmd+Alt+1/2/3` | 相同 |

设计取舍（均可重新绑定）：

- **`Ctrl/Cmd+B` 属于 harness 本体**——它是左侧栏开关（沿袭 VSCode 惯例），而 `Ctrl+Alt+B` 与 `Ctrl+Shift+B` 又分别是桌面端和浏览器里右侧栏的默认键。因此加粗在桌面端使用 `Ctrl+Shift+B`，浏览器里退到三修饰键组合。
- **绝不占用 `Ctrl+C` / `Ctrl+V` / `Ctrl+X` / `Ctrl+Z` / `Ctrl+Q`**——剪贴板、撤销与退出保护在平台层保留，注册时也会被直接拒绝。
- **引用命令在桌面 macOS/Windows 之外默认未绑定**：`Ctrl+Shift+Q`（Typora 惯例）落在退出保护保留区，与其生造一个别扭的组合，不如交给用户在设置里自行绑定。
- **Linux 浏览器** 在平台层几乎不允许任何修饰字母键（shell 自己的命令在那里同样无默认键），整套命令在 `web:linux` 默认未绑定，可按用户自行指派。
- 标题沿用 Microsoft Word 的 `Ctrl+Alt+1/2/3` 组合，贴合 Windows 用户习惯；行内代码沿用 Typora 的 `` Ctrl+Shift+` ``。

编辑器内的发送手势仍是 `Mod+Enter`（Windows 上为 `Ctrl+Enter`，macOS 上为 `Cmd+Enter`），占位提示文案现在会按平台显示正确的组合键。

## 已知限制与暂缓事项

- **有序列表重编号暂缓** — 续写有序列表会递增新项标记，但编辑或删除前项不会自动重编后续项。
- **暂未接入 `/` 与 `@` 触发** — 笔记本不参与斜杠命令与文件提及管线；这些手势属于其下方的普通输入框。
- **草稿仅会话生命周期** — store 让草稿跨重挂载与标签切换保留，但整页刷新会丢弃（无持久化键）。
- **无附件入口（拖入/粘贴）** — 笔记本面板自身不接收拖入/粘贴的文件；附件通过面板底部的回形针按钮走原生 composer 的文件选择与上传管线，选中文件成为 composer 轨道上的附件，随下一次笔记本发送一并送出（仅文件选择入口；直接向笔记本拖入/粘贴仍不生效）。
- **浏览器 bundle 内联了约 268 kB gzip 的 CodeMirror** — 即便关闭嵌入代码高亮（`codeLanguages: []`），`@codemirror/lang-markdown` 仍静态依赖 `@codemirror/lang-html`（连带 JavaScript 与 CSS 解析器），客户端打包器会把整条链内联进来；后续瘦身方向是把编辑器挂载拆到动态导入之后。

## 许可

MIT
