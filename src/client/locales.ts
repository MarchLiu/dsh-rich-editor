/** `richeditor` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'toggle.tooltip': 'Markdown 笔记本',
  'panel.placeholder': '用 Markdown 记录，支持列表、表格与 LaTeX 源码，{modEnter} 发送',
  'panel.submit': '发送',
  'panel.submitAria': '发送笔记本内容',
  'panel.close': '关闭笔记本',
  'panel.editorAria': 'Markdown 笔记本编辑器',
  'panel.preview': '预览',
  'panel.edit': '编辑',
  'panel.previewAria': '预览渲染结果',
  'panel.split': '并列',
  'panel.attach': '添加附件',
  'panel.sessionRef': '会话引用',
  'panel.selfReference': '不能引用当前会话自身',
  'command.toggle': '切换 Markdown 笔记本',
  'command.bold': '加粗',
  'command.italic': '斜体',
  'command.inlineCode': '行内代码',
  'command.codeBlock': '代码块',
  'command.bulletList': '无序列表',
  'command.orderedList': '有序列表',
  'command.quote': '引用',
  'command.heading1': '一级标题',
  'command.heading2': '二级标题',
  'command.heading3': '三级标题',
} satisfies Record<string, string>

/** The richeditor namespace key union. */
export type RichEditorKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'toggle.tooltip': 'Markdown notebook',
  'panel.placeholder': 'Write in Markdown — lists, tables and LaTeX source; {modEnter} sends',
  'panel.submit': 'Send',
  'panel.submitAria': 'Send notebook content',
  'panel.close': 'Close notebook',
  'panel.editorAria': 'Markdown notebook editor',
  'panel.preview': 'Preview',
  'panel.edit': 'Edit',
  'panel.previewAria': 'Preview the rendered result',
  'panel.split': 'Split',
  'panel.attach': 'Attach files',
  'panel.sessionRef': 'Session reference',
  'panel.selfReference': 'Cannot reference the current session',
  'command.toggle': 'Toggle Markdown notebook',
  'command.bold': 'Bold',
  'command.italic': 'Italic',
  'command.inlineCode': 'Inline code',
  'command.codeBlock': 'Code block',
  'command.bulletList': 'Bulleted list',
  'command.orderedList': 'Numbered list',
  'command.quote': 'Blockquote',
  'command.heading1': 'Heading 1',
  'command.heading2': 'Heading 2',
  'command.heading3': 'Heading 3',
} satisfies Record<RichEditorKey, string>
