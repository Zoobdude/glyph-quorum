import type * as Monaco from 'monaco-editor'

export interface TokenDef {
  id: string
  label: string
  description: string
  token: string       // type from typstTokenizer.ts (postfix .typst added automatically)
  defaultColor: string
  darkColor: string
  fontStyle: string   // fixed — not user-configurable to keep things simple
}

export const TOKEN_DEFS: TokenDef[] = [
  {
    id: 'heading',
    label: 'Heading',
    description: '= Title, == Section…',
    token: 'heading',
    defaultColor: '#1d4ed8',
    darkColor: '#8fb4ff',
    fontStyle: 'bold'
  },
  {
    id: 'keyword',
    label: 'Keyword',
    description: '#set, #let, #show, #if…',
    token: 'keyword',
    defaultColor: '#7c3aed',
    darkColor: '#c3a6ff',
    fontStyle: 'bold'
  },
  {
    id: 'function',
    label: 'Function',
    description: '#name, #rect, #align…',
    token: 'function',
    defaultColor: '#0369a1',
    darkColor: '#7cc7f7',
    fontStyle: ''
  },
  {
    id: 'bold',
    label: 'Bold text',
    description: '*bold*',
    token: 'bold',
    defaultColor: '#111827',
    darkColor: '#f4f6fb',
    fontStyle: 'bold'
  },
  {
    id: 'italic',
    label: 'Italic text',
    description: '_italic_',
    token: 'italic',
    defaultColor: '#374151',
    darkColor: '#d5dae6',
    fontStyle: 'italic'
  },
  {
    id: 'string',
    label: 'String',
    description: '"text"',
    token: 'string',
    defaultColor: '#059669',
    darkColor: '#86d9a8',
    fontStyle: ''
  },
  {
    id: 'number',
    label: 'Number / Unit',
    description: '12pt, 50%, 1.5em…',
    token: 'number',
    defaultColor: '#b45309',
    darkColor: '#e8b27d',
    fontStyle: ''
  },
  {
    id: 'comment',
    label: 'Comment',
    description: '// line  /* block */',
    token: 'comment',
    defaultColor: '#9ca3af',
    darkColor: '#7f899c',
    fontStyle: 'italic'
  },
  {
    id: 'math',
    label: 'Math',
    description: '$x^2 + y^2$',
    token: 'math',
    defaultColor: '#c2410c',
    darkColor: '#f0a987',
    fontStyle: ''
  },
  {
    id: 'raw',
    label: 'Raw / Code',
    description: '`inline`  ```block```',
    token: 'raw',
    defaultColor: '#0f766e',
    darkColor: '#7fd1c7',
    fontStyle: ''
  },
  {
    id: 'label',
    label: 'Label',
    description: '<fig:one>',
    token: 'label',
    defaultColor: '#7e22ce',
    darkColor: '#cfa8f5',
    fontStyle: ''
  },
  {
    id: 'reference',
    label: 'Reference',
    description: '@fig:one',
    token: 'reference',
    defaultColor: '#be185d',
    darkColor: '#f49ac1',
    fontStyle: ''
  },
  {
    id: 'list',
    label: 'List marker',
    description: '-, +, 1.',
    token: 'list',
    defaultColor: '#2563eb',
    darkColor: '#8fb4ff',
    fontStyle: 'bold'
  },
  {
    id: 'escape',
    label: 'Escape',
    description: '\\* \\_ \\#…',
    token: 'escape',
    defaultColor: '#6b7280',
    darkColor: '#a3acbd',
    fontStyle: ''
  },
  {
    id: 'rule',
    label: 'Horizontal rule',
    description: '---',
    token: 'rule',
    defaultColor: '#d1d5db',
    darkColor: '#5b6578',
    fontStyle: ''
  },
  {
    id: 'bolditalic',
    label: 'Bold italic text',
    description: '*_both_*',
    token: 'bolditalic',
    defaultColor: '#111827',
    darkColor: '#f4f6fb',
    fontStyle: 'bold italic'
  },
  {
    id: 'parameter',
    label: 'Argument name',
    description: 'columns:, fill:…',
    token: 'parameter',
    defaultColor: '#0f766e',
    darkColor: '#8ad1c8',
    fontStyle: ''
  },
  {
    id: 'constant',
    label: 'Constant',
    description: 'auto, none, left, red…',
    token: 'constant',
    defaultColor: '#b45309',
    darkColor: '#e8b27d',
    fontStyle: ''
  },
  {
    id: 'variable',
    label: 'Variable',
    description: 'row, it, my-value…',
    token: 'variable',
    defaultColor: '#1f2937',
    darkColor: '#dfe4ee',
    fontStyle: ''
  },
  {
    id: 'property',
    label: 'Property',
    description: 'it.body',
    token: 'property',
    defaultColor: '#1f2937',
    darkColor: '#dfe4ee',
    fontStyle: ''
  },
  {
    id: 'operator',
    label: 'Operator',
    description: '+, ==, =>…',
    token: 'operator',
    defaultColor: '#64748b',
    darkColor: '#9aa6ba',
    fontStyle: ''
  },
  {
    id: 'delimiter',
    label: 'Bracket / comma',
    description: '( ) [ ] { } ,',
    token: 'delimiter',
    defaultColor: '#64748b',
    darkColor: '#9aa6ba',
    fontStyle: ''
  },
  {
    id: 'link',
    label: 'Link',
    description: 'https://…',
    token: 'link',
    defaultColor: '#0369a1',
    darkColor: '#7cc7f7',
    fontStyle: ''
  }
]

export type TokenColors = Record<string, string>  // id → hex color

export const DEFAULT_TOKEN_COLORS: TokenColors = Object.fromEntries(
  TOKEN_DEFS.map(d => [d.id, d.defaultColor])
)

const EDITOR_UI_COLORS = {
  'editor.background': '#f5f8ff00',
  'editor.foreground': '#1a1d2e',
  'editorLineNumber.foreground': '#c4c9d6',
  'editorLineNumber.activeForeground': '#6b7280',
  'editor.lineHighlightBackground': '#0000000a',
  'editor.selectionBackground': '#2563eb26',
  'editor.inactiveSelectionBackground': '#2563eb14',
  'editorCursor.foreground': '#2563eb',
  'editorWhitespace.foreground': '#e5e7eb',
  'editorIndentGuide.background1': '#e5e7eb',
  'editorIndentGuide.activeBackground1': '#d1d5db',
  'scrollbarSlider.background': '#00000018',
  'scrollbarSlider.hoverBackground': '#00000030',
  'scrollbarSlider.activeBackground': '#00000040',
  'focusBorder': '#00000000',
}

const DARK_EDITOR_UI_COLORS = {
  'editor.background': '#181c2500',
  'editor.foreground': '#e6e9f0',
  'editorLineNumber.foreground': '#4a5365',
  'editorLineNumber.activeForeground': '#a3acbd',
  'editor.lineHighlightBackground': '#ffffff0a',
  'editor.selectionBackground': '#6b9bff40',
  'editor.inactiveSelectionBackground': '#6b9bff22',
  'editorCursor.foreground': '#6b9bff',
  'editorWhitespace.foreground': '#2a303d',
  'editorIndentGuide.background1': '#2a303d',
  'editorIndentGuide.activeBackground1': '#3a4252',
  'scrollbarSlider.background': '#ffffff18',
  'scrollbarSlider.hoverBackground': '#ffffff30',
  'scrollbarSlider.activeBackground': '#ffffff40',
  'focusBorder': '#00000000',
}

export function buildMonacoTheme(
  colors: TokenColors,
  dark = false
): Monaco.editor.IStandaloneThemeData {
  const rules: Monaco.editor.ITokenThemeRule[] = TOKEN_DEFS.map(def => {
    const color = colors[def.id] ?? (dark ? def.darkColor : def.defaultColor)
    return {
      token: `${def.token}.typst`,
      foreground: color.replace('#', ''),
      fontStyle: def.fontStyle
    }
  })

  return {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules,
    colors: dark ? DARK_EDITOR_UI_COLORS : EDITOR_UI_COLORS
  }
}
