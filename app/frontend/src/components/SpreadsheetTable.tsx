import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bold,
  ClipboardPaste,
  ChevronDown,
  Combine,
  Columns3,
  Copy,
  Italic,
  PaintBucket,
  Redo2,
  RotateCcw,
  Rows3,
  Scissors,
  SquareDashed,
  Split,
  Table2,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

import type {
  CellHorizontalAlign,
  CellStyle,
  FlexibleTable,
  TableSpan,
} from '../types'
import {
  cssColorToHex,
  hasRichFormattingHtml,
  plainTextToHtml,
  richHtmlForCell,
  sanitizeRichHtml,
  setRichHtml,
} from '../lib/richText'
import {
  effectiveReportCellStyle,
  type TableVariant,
} from '../report/measure'

function SheetRichContent({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (ref.current) setRichHtml(ref.current, html)
  }, [html])
  return <div className="sheet-cell-content" ref={ref} />
}

interface GridPoint {
  row: number
  col: number
}

interface GridSelection {
  anchor: GridPoint
  focus: GridPoint
}

interface GridBounds {
  top: number
  bottom: number
  left: number
  right: number
}

interface InlineFormat {
  bold: boolean
  italic: boolean
  color?: string
  background?: string
}

interface Props {
  table: FlexibleTable
  variant: TableVariant
  readOnlyColumns?: number[]
  tableNumber?: number
  onChange: (next: FlexibleTable) => void
  onSave?: () => Promise<boolean> | boolean | void
  onDelete: () => void
  dragHandle?: ReactNode
}

const MIN_COLUMN_WIDTH = 64
const MAX_COLUMN_WIDTH = 640
const DEFAULT_COLUMN_WIDTH = 160
const DEFAULT_ROW_HEIGHT = 30
const MIN_ROW_HEIGHT = 22
const MAX_ROW_HEIGHT = 220
const MAX_HISTORY = 60
const FONT_OPTIONS = ['Microsoft YaHei', 'Microsoft YaHei UI', 'Arial', 'Segoe UI', 'SimSun']
const RECENT_COLORS_KEY = 'deck.sheet.recentColors'
const THEME_COLORS = [
  ['#ffffff', '#000000', '#e7e6e6', '#44546a', '#4472c4', '#ed7d31', '#a5a5a5', '#70ad47', '#5b9bd5', '#ffc000'],
  ['#f2f2f2', '#7f7f7f', '#d0cece', '#d9e1f2', '#deebf7', '#fce4d6', '#ededed', '#e2efda', '#ddebf7', '#fff2cc'],
  ['#d9d9d9', '#595959', '#aea9a9', '#b4c6e7', '#bdd7ee', '#f8cbad', '#dbdbdb', '#c6e0b4', '#bdd7ee', '#ffe699'],
  ['#bfbfbf', '#404040', '#898989', '#8497b0', '#9dc3e6', '#f4b183', '#c9c9c9', '#a9d08e', '#9dc3e6', '#ffd966'],
  ['#a6a6a6', '#262626', '#6b6767', '#344a68', '#2f75b5', '#c65911', '#767171', '#548235', '#2e75b6', '#bf9000'],
]
const STANDARD_COLORS = [
  '#c00000',
  '#ff0000',
  '#ffc000',
  '#ffff00',
  '#92d050',
  '#00b050',
  '#00b0f0',
  '#0070c0',
  '#002060',
  '#7030a0',
]

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function tableWidth(rows: string[][]): number {
  return Math.max(1, ...rows.map((row) => row.length))
}

function cellKey(row: number, col: number): string {
  return `${row}:${col}`
}

function firstHeaderRow(table: FlexibleTable): number {
  const rows = table.header_rows ?? [0]
  return rows.length ? Math.min(...rows) : 0
}

function cellHasNoBorder(table: FlexibleTable, row: number, col: number): boolean {
  return (
    table.cell_styles?.[cellKey(row, col)]?.border === 'none' ||
    row < firstHeaderRow(table)
  )
}

function cloneTable(table: FlexibleTable): FlexibleTable {
  return {
    ...table,
    rows: table.rows.map((row) => [...row]),
    header_rows: [...(table.header_rows ?? [0])],
    ...(table.column_widths ? { column_widths: [...table.column_widths] } : {}),
    ...(table.source_row_heights
      ? { source_row_heights: [...table.source_row_heights] }
      : {}),
    ...(table.row_heights ? { row_heights: [...table.row_heights] } : {}),
    ...(table.spans?.length ? { spans: table.spans.map((span) => ({ ...span })) } : {}),
    ...(table.cell_styles
      ? {
          cell_styles: Object.fromEntries(
            Object.entries(table.cell_styles).map(([key, style]) => [key, { ...style }]),
          ),
        }
      : {}),
    ...(table.cell_html
      ? { cell_html: Object.fromEntries(Object.entries(table.cell_html)) }
      : {}),
  }
}

function spanMaps(table: FlexibleTable) {
  const anchors = new Map<string, TableSpan>()
  const covered = new Set<string>()
  for (const span of table.spans ?? []) {
    anchors.set(cellKey(span.r, span.c), span)
    for (let row = span.r; row < span.r + span.rs; row += 1) {
      for (let col = span.c; col < span.c + span.cs; col += 1) {
        if (row !== span.r || col !== span.c) covered.add(cellKey(row, col))
      }
    }
  }
  return { anchors, covered }
}

function anchorOf(table: FlexibleTable, point: GridPoint): GridPoint {
  for (const span of table.spans ?? []) {
    if (
      point.row >= span.r &&
      point.row < span.r + span.rs &&
      point.col >= span.c &&
      point.col < span.c + span.cs
    ) {
      return { row: span.r, col: span.c }
    }
  }
  return point
}

function boundsOf(selection: GridSelection): GridBounds {
  return {
    top: Math.min(selection.anchor.row, selection.focus.row),
    bottom: Math.max(selection.anchor.row, selection.focus.row),
    left: Math.min(selection.anchor.col, selection.focus.col),
    right: Math.max(selection.anchor.col, selection.focus.col),
  }
}

function samePoint(left: GridPoint | null, right: GridPoint | null): boolean {
  return Boolean(left && right && left.row === right.row && left.col === right.col)
}

function insideBounds(bounds: GridBounds, row: number, col: number): boolean {
  return row >= bounds.top && row <= bounds.bottom && col >= bounds.left && col <= bounds.right
}

function spanIntersectsBounds(span: TableSpan, bounds: GridBounds): boolean {
  return !(
    span.r + span.rs - 1 < bounds.top ||
    span.r > bounds.bottom ||
    span.c + span.cs - 1 < bounds.left ||
    span.c > bounds.right
  )
}

function spanMatchesBounds(span: TableSpan, bounds: GridBounds): boolean {
  return (
    span.r === bounds.top &&
    span.c === bounds.left &&
    span.rs === bounds.bottom - bounds.top + 1 &&
    span.cs === bounds.right - bounds.left + 1
  )
}

function editorPlainText(editor: HTMLElement): string {
  return editor.innerText.replace(/\r\n?/g, '\n')
}

function insertPlainText(text: string) {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return
  const range = selection.getRangeAt(0)
  range.deleteContents()
  const node = document.createTextNode(text.replace(/\r\n?/g, '\n'))
  range.insertNode(node)
  range.setStartAfter(node)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
}

function editorSelectionRange(editor: HTMLElement): Range | null {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return null
  const range = selection.getRangeAt(0)
  return editor.contains(range.commonAncestorContainer) ? range : null
}

function normalizeRows(rows: string[][], minimumRows = 1, minimumCols = 1): string[][] {
  const width = Math.max(minimumCols, tableWidth(rows))
  const next = rows.map((row) => [
    ...row,
    ...(Array(Math.max(0, width - row.length)).fill('') as string[]),
  ])
  while (next.length < minimumRows) next.push(Array(width).fill(''))
  return next.length ? next : [Array(width).fill('')]
}

function columnLabel(index: number): string {
  let value = Math.max(0, index) + 1
  let label = ''
  while (value > 0) {
    const remainder = (value - 1) % 26
    label = String.fromCharCode(65 + remainder) + label
    value = Math.floor((value - 1) / 26)
  }
  return label
}

function address(point: GridPoint): string {
  return `${columnLabel(point.col)}${point.row + 1}`
}

function color(value: string | undefined): string | undefined {
  if (!value) return undefined
  const normalized = value.replace(/^#/, '').trim()
  if (!/^[0-9a-f]{6}$/i.test(normalized)) return undefined
  return `#${normalized}`
}

function columnWidthsFor(table: FlexibleTable, width: number): number[] {
  return Array.from({ length: width }, (_, index) => {
    const value = Number(table.column_widths?.[index])
    return Number.isFinite(value)
      ? clamp(value, MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
      : DEFAULT_COLUMN_WIDTH
  })
}

function rowHeightsFor(table: FlexibleTable, height: number): number[] {
  const sourceHeights = table.row_heights ?? table.source_row_heights
  return Array.from({ length: height }, (_, index) => {
    const value = Number(sourceHeights?.[index])
    return Number.isFinite(value)
      ? clamp(value, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT)
      : DEFAULT_ROW_HEIGHT
  })
}

function adjustSpansOnInsert(
  spans: TableSpan[] | undefined,
  axis: 'row' | 'column',
  at: number,
): TableSpan[] | undefined {
  if (!spans?.length) return spans
  return spans.map((span) => {
    const start = axis === 'row' ? span.r : span.c
    const size = axis === 'row' ? span.rs : span.cs
    if (at <= start) {
      return axis === 'row' ? { ...span, r: start + 1 } : { ...span, c: start + 1 }
    }
    if (at < start + size) {
      return axis === 'row' ? { ...span, rs: size + 1 } : { ...span, cs: size + 1 }
    }
    return span
  })
}

function adjustSpansOnDelete(
  spans: TableSpan[] | undefined,
  axis: 'row' | 'column',
  from: number,
  to: number,
): TableSpan[] | undefined {
  if (!spans?.length) return spans
  const count = to - from + 1
  const next: TableSpan[] = []
  for (const span of spans) {
    const start = axis === 'row' ? span.r : span.c
    const size = axis === 'row' ? span.rs : span.cs
    const end = start + size - 1
    if (start <= to && end >= from) continue
    if (start > to) {
      next.push(
        axis === 'row' ? { ...span, r: start - count } : { ...span, c: start - count },
      )
    } else {
      next.push(span)
    }
  }
  return next.length ? next : undefined
}

function adjustStylesOnInsert(
  styles: Record<string, CellStyle> | undefined,
  axis: 'row' | 'column',
  at: number,
): Record<string, CellStyle> | undefined {
  if (!styles) return styles
  const next: Record<string, CellStyle> = {}
  for (const [key, style] of Object.entries(styles)) {
    const [rawRow, rawCol] = key.split(':').map(Number)
    const row = axis === 'row' && rawRow >= at ? rawRow + 1 : rawRow
    const col = axis === 'column' && rawCol >= at ? rawCol + 1 : rawCol
    next[cellKey(row, col)] = { ...style }
  }
  return Object.keys(next).length ? next : undefined
}

function adjustStylesOnDelete(
  styles: Record<string, CellStyle> | undefined,
  axis: 'row' | 'column',
  from: number,
  to: number,
): Record<string, CellStyle> | undefined {
  if (!styles) return styles
  const count = to - from + 1
  const next: Record<string, CellStyle> = {}
  for (const [key, style] of Object.entries(styles)) {
    const [rawRow, rawCol] = key.split(':').map(Number)
    const coordinate = axis === 'row' ? rawRow : rawCol
    if (coordinate >= from && coordinate <= to) continue
    const row = axis === 'row' && rawRow > to ? rawRow - count : rawRow
    const col = axis === 'column' && rawCol > to ? rawCol - count : rawCol
    next[cellKey(row, col)] = { ...style }
  }
  return Object.keys(next).length ? next : undefined
}

function adjustCellHtmlOnInsert(
  cellHtml: Record<string, string> | undefined,
  axis: 'row' | 'column',
  at: number,
): Record<string, string> | undefined {
  if (!cellHtml) return cellHtml
  const next: Record<string, string> = {}
  for (const [key, html] of Object.entries(cellHtml)) {
    const [rawRow, rawCol] = key.split(':').map(Number)
    const row = axis === 'row' && rawRow >= at ? rawRow + 1 : rawRow
    const col = axis === 'column' && rawCol >= at ? rawCol + 1 : rawCol
    next[cellKey(row, col)] = html
  }
  return Object.keys(next).length ? next : undefined
}

function adjustCellHtmlOnDelete(
  cellHtml: Record<string, string> | undefined,
  axis: 'row' | 'column',
  from: number,
  to: number,
): Record<string, string> | undefined {
  if (!cellHtml) return cellHtml
  const count = to - from + 1
  const next: Record<string, string> = {}
  for (const [key, html] of Object.entries(cellHtml)) {
    const [rawRow, rawCol] = key.split(':').map(Number)
    const coordinate = axis === 'row' ? rawRow : rawCol
    if (coordinate >= from && coordinate <= to) continue
    const row = axis === 'row' && rawRow > to ? rawRow - count : rawRow
    const col = axis === 'column' && rawCol > to ? rawCol - count : rawCol
    next[cellKey(row, col)] = html
  }
  return Object.keys(next).length ? next : undefined
}

function parseClipboardGrid(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const finishRow = () => {
    row.push(cell)
    rows.push(row)
    row = []
    cell = ''
  }
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (char === '"') {
      if (quoted && source[index + 1] === '"') {
        cell += '"'
        index += 1
      } else {
        quoted = !quoted
      }
    } else if (!quoted && char === '\t') {
      row.push(cell)
      cell = ''
    } else if (!quoted && char === '\n') {
      finishRow()
    } else {
      cell += char
    }
  }
  if (cell.length || row.length) finishRow()
  if (source.endsWith('\n') && rows.at(-1)?.length === 1 && rows.at(-1)?.[0] === '') {
    rows.pop()
  }
  return rows.length ? rows : [['']]
}

function exportGrid(rows: string[][], bounds: GridBounds): string {
  return Array.from({ length: bounds.bottom - bounds.top + 1 }, (_, rowOffset) =>
    Array.from(
      { length: bounds.right - bounds.left + 1 },
      (_, colOffset) => rows[bounds.top + rowOffset]?.[bounds.left + colOffset] ?? '',
    ).join('\t'),
  ).join('\r\n')
}

async function copyText(value: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(value).then(
      () => true,
      () => false,
    )
  }
  const textarea = document.createElement('textarea')
  textarea.value = value
  textarea.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  textarea.remove()
  return copied
}

function ToolButton({
  label,
  onClick,
  disabled,
  active,
  preserveFocus,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  active?: boolean
  preserveFocus?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={`sheet-tool${active ? ' is-active' : ''}`}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      onMouseDown={preserveFocus ? (event) => event.preventDefault() : undefined}
    >
      {children}
    </button>
  )
}

function readRecentColors(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_COLORS_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => /^#[0-9a-f]{6}$/i.test(value)).slice(0, 10)
      : []
  } catch {
    return []
  }
}

function ColorPalette({
  label,
  currentColor,
  children,
  onSelect,
}: {
  label: string
  currentColor?: string
  children: ReactNode
  onSelect: (color: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [recent, setRecent] = useState<string[]>(readRecentColors)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const apply = (value: string) => {
    onSelect(value)
    if (/^#[0-9a-f]{6}$/i.test(value)) {
      const next = [value, ...recent.filter((item) => item !== value)].slice(0, 10)
      setRecent(next)
      try {
        window.localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(next))
      } catch {
        // The selected color still applies when storage is unavailable.
      }
    }
    setOpen(false)
  }

  return (
    <div className="sheet-color-picker" ref={rootRef}>
      <button
        type="button"
        className={`sheet-color-trigger ${open ? 'is-open' : ''}`}
        title={label}
        aria-label={label}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((value) => !value)}
      >
        {children}
        <span
          className="sheet-color-current"
          style={{ backgroundColor: currentColor || 'transparent' }}
        />
        <ChevronDown size={9} />
      </button>
      {open && (
        <div
          className="sheet-color-menu"
          role="dialog"
          aria-label={`${label}色板`}
          onMouseDown={(event) => event.preventDefault()}
        >
          <div className="sheet-color-heading">
            <strong>主题颜色</strong>
            <button type="button" onClick={() => apply('')}>
              自动
            </button>
          </div>
          <div className="sheet-theme-colors">
            {THEME_COLORS.map((row, rowIndex) => (
              <div key={rowIndex}>
                {row.map((value) => (
                  <button
                    type="button"
                    key={`${rowIndex}-${value}`}
                    className="sheet-color-swatch"
                    title={value.toUpperCase()}
                    aria-label={value.toUpperCase()}
                    style={{ backgroundColor: value }}
                    onClick={() => apply(value)}
                  />
                ))}
              </div>
            ))}
          </div>
          <strong className="sheet-color-section-title">标准色</strong>
          <div className="sheet-standard-colors">
            {STANDARD_COLORS.map((value) => (
              <button
                type="button"
                key={value}
                className="sheet-color-swatch"
                title={value.toUpperCase()}
                aria-label={value.toUpperCase()}
                style={{ backgroundColor: value }}
                onClick={() => apply(value)}
              />
            ))}
          </div>
          <strong className="sheet-color-section-title">最近使用颜色</strong>
          <div className="sheet-recent-colors">
            {recent.length ? (
              recent.map((value) => (
                <button
                  type="button"
                  key={value}
                  className="sheet-color-swatch"
                  title={value.toUpperCase()}
                  aria-label={value.toUpperCase()}
                  style={{ backgroundColor: value }}
                  onClick={() => apply(value)}
                />
              ))
            ) : (
              <span>尚无最近使用颜色</span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function SpreadsheetTable({
  table,
  variant,
  readOnlyColumns = [],
  tableNumber = 1,
  onChange,
  onSave,
  onDelete,
  dragHandle,
}: Props) {
  const rows = normalizeRows(table.rows)
  const width = tableWidth(rows)
  const headerRows = table.header_rows ?? [0]
  const spanInfo = useMemo(() => spanMaps(table), [table])
  const gridRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  const tableRef = useRef(table)
  tableRef.current = table
  const editingRef = useRef<GridPoint | null>(null)
  const draftRef = useRef('')
  const draftHtmlRef = useRef('')
  const savedRangeRef = useRef<Range | null>(null)
  const pendingCaretRef = useRef<{ x: number; y: number } | null>(null)
  const pointerDownRef = useRef<{
    point: GridPoint
    x: number
    y: number
    shiftKey: boolean
  } | null>(null)
  const draggingRef = useRef(false)
  const dragMovedRef = useRef(false)
  const cancelEditRef = useRef(false)
  const [selection, setSelection] = useState<GridSelection>({
    anchor: { row: 0, col: 0 },
    focus: { row: 0, col: 0 },
  })
  const [editing, setEditing] = useState<GridPoint | null>(null)
  const [inlineFormat, setInlineFormat] = useState<InlineFormat>({
    bold: false,
    italic: false,
  })
  const [undoStack, setUndoStack] = useState<FlexibleTable[]>([])
  const [redoStack, setRedoStack] = useState<FlexibleTable[]>([])
  const [notice, setNotice] = useState('')
  const [sizePreview, setSizePreview] = useState<{
    axis: 'row' | 'column'
    index: number
    value: number
  } | null>(null)

  const selected = boundsOf(selection)
  const current = anchorOf(table, selection.focus)
  const columnWidths = columnWidthsFor(table, width).map((value, index) =>
    sizePreview?.axis === 'column' && sizePreview.index === index
      ? sizePreview.value
      : value,
  )
  const rowHeights = rowHeightsFor(table, rows.length).map((value, index) =>
    sizePreview?.axis === 'row' && sizePreview.index === index ? sizePreview.value : value,
  )

  useEffect(() => {
    setSelection({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } })
    setEditing(null)
    editingRef.current = null
    draftRef.current = ''
    draftHtmlRef.current = ''
    savedRangeRef.current = null
    pendingCaretRef.current = null
    pointerDownRef.current = null
    draggingRef.current = false
    dragMovedRef.current = false
    setUndoStack([])
    setRedoStack([])
    setInlineFormat({ bold: false, italic: false })
    setNotice('')
    setSizePreview(null)
  }, [table.id])

  useEffect(() => {
    setSelection((previous) => ({
      anchor: {
        row: clamp(previous.anchor.row, 0, rows.length - 1),
        col: clamp(previous.anchor.col, 0, width - 1),
      },
      focus: {
        row: clamp(previous.focus.row, 0, rows.length - 1),
        col: clamp(previous.focus.col, 0, width - 1),
      },
    }))
  }, [rows.length, width])

  const persist = useCallback(
    (next: FlexibleTable, remember = true) => {
      const baseTable = tableRef.current
      if (remember) {
        setUndoStack((previous) => [
          ...previous.slice(-(MAX_HISTORY - 1)),
          cloneTable(baseTable),
        ])
        setRedoStack([])
      }
      tableRef.current = next
      setNotice('')
      onChange(next)
    },
    [onChange],
  )

  const placeSelection = useCallback(
    (point: GridPoint, extend = false) => {
      const safe = anchorOf(table, {
        row: clamp(point.row, 0, rows.length - 1),
        col: clamp(point.col, 0, width - 1),
      })
      if (readOnlyColumns.includes(safe.col)) {
        setSelection({ anchor: safe, focus: safe })
        setNotice('自动转换列由截止日期自动生成，不能直接编辑')
        return
      }
      setSelection((previous) => ({ anchor: extend ? previous.anchor : safe, focus: safe }))
      window.requestAnimationFrame(() =>
        gridRef.current
          ?.querySelector<HTMLElement>(`[data-grid-cell="${safe.row}-${safe.col}"]`)
          ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
      )
    },
    [rows.length, table, width],
  )

  const startEditing = useCallback(
    (
      point: GridPoint,
      initialValue?: string,
      caret?: { x: number; y: number } | null,
    ) => {
      const safe = anchorOf(table, {
        row: clamp(point.row, 0, rows.length - 1),
        col: clamp(point.col, 0, width - 1),
      })
      const value = initialValue ?? rows[safe.row]?.[safe.col] ?? ''
      const html = initialValue
        ? plainTextToHtml(initialValue)
        : richHtmlForCell(table, safe.row, safe.col)
      setSelection({ anchor: safe, focus: safe })
      setEditing(safe)
      editingRef.current = safe
      draftRef.current = value
      draftHtmlRef.current = html
      savedRangeRef.current = null
      pendingCaretRef.current = caret ?? null
      cancelEditRef.current = false
      setInlineFormat({
        bold: Boolean(table.cell_styles?.[cellKey(safe.row, safe.col)]?.bold),
        italic: Boolean(table.cell_styles?.[cellKey(safe.row, safe.col)]?.italic),
      })
    },
    [readOnlyColumns, rows, table, width],
  )

  const syncEditorDraft = useCallback((editor?: HTMLElement | null) => {
    const currentEditor = editor ?? editorRef.current
    if (!currentEditor) return
    draftRef.current = editorPlainText(currentEditor)
    draftHtmlRef.current = currentEditor.innerHTML
    const range = editorSelectionRange(currentEditor)
    if (!range) return
    savedRangeRef.current = range.cloneRange()
    const foreground = cssColorToHex(document.queryCommandValue('foreColor'))
    const background = cssColorToHex(document.queryCommandValue('hiliteColor'))
    setInlineFormat((previous) => {
      const next = {
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        color: foreground,
        background,
      }
      return previous.bold === next.bold &&
        previous.italic === next.italic &&
        previous.color === next.color &&
        previous.background === next.background
        ? previous
        : next
    })
  }, [])

  const focusEditorSelection = useCallback(() => {
    const editor = editorRef.current
    if (!editor) return
    editor.focus({ preventScroll: true })
    const savedRange = savedRangeRef.current
    if (!savedRange || !editor.contains(savedRange.commonAncestorContainer)) return
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(savedRange)
  }, [])

  const applyInlineFormat = useCallback(
    (command: 'bold' | 'italic' | 'foreColor' | 'hiliteColor', value?: string) => {
      const editor = editorRef.current
      if (!editor) {
        setNotice('请先进入单元格并选中要修改的文字')
        return
      }
      focusEditorSelection()
      document.execCommand('styleWithCSS', false, 'true')
      const applied = document.execCommand(command, false, value)
      if (!applied && command === 'hiliteColor') {
        document.execCommand('backColor', false, value)
      }
      syncEditorDraft(editor)
      window.requestAnimationFrame(focusEditorSelection)
    },
    [focusEditorSelection, syncEditorDraft],
  )

  const clearInlineFormat = useCallback(() => {
    const editor = editorRef.current
    if (!editor) {
      setNotice('请先进入单元格并选中要清除格式的文字')
      return
    }
    focusEditorSelection()
    document.execCommand('removeFormat')
    syncEditorDraft(editor)
    window.requestAnimationFrame(focusEditorSelection)
  }, [focusEditorSelection, syncEditorDraft])

  useLayoutEffect(() => {
    if (!editing) return
    const editor = editorRef.current
    if (!editor) return
    setRichHtml(editor, draftHtmlRef.current)
    editor.focus({ preventScroll: true })

    const selection = window.getSelection()
    if (!selection) {
      pendingCaretRef.current = null
      return
    }
    selection.removeAllRanges()
    const pointer = pendingCaretRef.current
    const pointerRange = pointer ? document.caretRangeFromPoint?.(pointer.x, pointer.y) : null
    if (pointerRange && editor.contains(pointerRange.startContainer)) {
      selection.addRange(pointerRange)
    } else {
      const range = document.createRange()
      range.selectNodeContents(editor)
      range.collapse(false)
      selection.addRange(range)
    }
    pendingCaretRef.current = null
    syncEditorDraft(editor)
  }, [editing, syncEditorDraft])

  const setCellContent = useCallback(
    (point: GridPoint, value: string, richHtml?: string | null) => {
      const baseTable = tableRef.current
      const safe = anchorOf(baseTable, point)
      const baseRows = normalizeRows(baseTable.rows)
      const currentValue = baseRows[safe.row]?.[safe.col] ?? ''
      const normalizedHtml =
        richHtml && hasRichFormattingHtml(richHtml) ? sanitizeRichHtml(richHtml) : ''
      const nextCellHtml = { ...(baseTable.cell_html ?? {}) }
      const key = cellKey(safe.row, safe.col)
      if (normalizedHtml) nextCellHtml[key] = normalizedHtml
      else delete nextCellHtml[key]
      const htmlChanged =
        (baseTable.cell_html?.[key] ?? '') !== (normalizedHtml || '')
      if (currentValue === value && !htmlChanged) return
      const nextRows = baseRows.map((row, rowIndex) =>
        rowIndex === safe.row
          ? row.map((cell, colIndex) => (colIndex === safe.col ? value : cell))
          : row,
      )
      persist({
        ...baseTable,
        rows: nextRows,
        cell_html: Object.keys(nextCellHtml).length ? nextCellHtml : undefined,
      })
    },
    [persist],
  )

  const setCellValue = useCallback(
    (point: GridPoint, value: string) => {
      setCellContent(point, value)
    },
    [setCellContent],
  )

  const finishEditing = useCallback(
    (next?: GridPoint, cancel = false) => {
      const point = editingRef.current
      if (!point) return
      if (!cancel && editorRef.current) {
        syncEditorDraft(editorRef.current)
      }
      editingRef.current = null
      setEditing(null)
      if (!cancel) setCellContent(point, draftRef.current, draftHtmlRef.current)
      if (next) placeSelection(next)
      window.requestAnimationFrame(() => gridRef.current?.focus())
    },
    [placeSelection, setCellContent, syncEditorDraft],
  )

  const saveEditing = useCallback(() => {
    if (!editingRef.current) {
      void onSave?.()
      return
    }
    finishEditing()
    if (!onSave) {
      setNotice('当前单元格已提交')
      return
    }
    setNotice('正在保存当前单元格')
    Promise.resolve(onSave()).then(
      (saved) => setNotice(saved === false ? '保存失败，请查看页面提示' : '已保存当前单元格'),
      () => setNotice('保存失败，请查看页面提示'),
    )
  }, [finishEditing, onSave])

  const moveSelection = useCallback(
    (rowDelta: number, colDelta: number, extend = false) => {
      placeSelection(
        {
          row: clamp(current.row + rowDelta, 0, rows.length - 1),
          col: clamp(current.col + colDelta, 0, width - 1),
        },
        extend,
      )
    },
    [current.col, current.row, placeSelection, rows.length, width],
  )

  const clearSelection = useCallback(() => {
    const nextRows = rows.map((row, rowIndex) =>
      row.map((cell, colIndex) => (insideBounds(selected, rowIndex, colIndex) ? '' : cell)),
    )
    const nextCellHtml = { ...(table.cell_html ?? {}) }
    for (let row = selected.top; row <= selected.bottom; row += 1) {
      for (let col = selected.left; col <= selected.right; col += 1) {
        delete nextCellHtml[cellKey(row, col)]
      }
    }
    persist({
      ...table,
      rows: nextRows,
      cell_html: Object.keys(nextCellHtml).length ? nextCellHtml : undefined,
    })
    setNotice('已清除所选内容')
  }, [persist, rows, selected, table])

  const copySelection = useCallback(async () => {
    const copied = await copyText(exportGrid(rows, selected))
    setNotice(
      copied
        ? `已复制 ${selected.bottom - selected.top + 1}×${selected.right - selected.left + 1}`
        : '复制失败',
    )
    return copied
  }, [rows, selected])

  const cutSelection = useCallback(async () => {
    if (!(await copySelection())) return
    clearSelection()
    setNotice('已剪切所选内容')
  }, [clearSelection, copySelection])

  const applyPaste = useCallback(
    (text: string) => {
      const source = parseClipboardGrid(text)
      const sourceHeight = Math.max(1, source.length)
      const sourceWidth = Math.max(1, ...source.map((row) => row.length))
      const selectedHeight = selected.bottom - selected.top + 1
      const selectedWidth = selected.right - selected.left + 1
      const rangePaste = selectedHeight > 1 || selectedWidth > 1
      const targetHeight = rangePaste ? selectedHeight : sourceHeight
      const targetWidth = rangePaste ? selectedWidth : sourceWidth
      const nextRows = normalizeRows(
        rows,
        selected.top + targetHeight,
        selected.left + targetWidth,
      )
      for (let rowOffset = 0; rowOffset < targetHeight; rowOffset += 1) {
        for (let colOffset = 0; colOffset < targetWidth; colOffset += 1) {
          const row = selected.top + rowOffset
          const col = selected.left + colOffset
          nextRows[row][col] =
            source[rowOffset % sourceHeight]?.[colOffset % sourceWidth] ?? ''
        }
      }
      const nextCellHtml = { ...(table.cell_html ?? {}) }
      for (let rowOffset = 0; rowOffset < targetHeight; rowOffset += 1) {
        for (let colOffset = 0; colOffset < targetWidth; colOffset += 1) {
          delete nextCellHtml[
            cellKey(selected.top + rowOffset, selected.left + colOffset)
          ]
        }
      }
      persist({
        ...table,
        rows: nextRows,
        cell_html: Object.keys(nextCellHtml).length ? nextCellHtml : undefined,
      })
      setSelection({
        anchor: { row: selected.top, col: selected.left },
        focus: {
          row: selected.top + targetHeight - 1,
          col: selected.left + targetWidth - 1,
        },
      })
      setNotice(`已粘贴 ${targetHeight}×${targetWidth} 个单元格`)
    },
    [persist, rows, selected, table],
  )

  const undo = useCallback(() => {
    const previous = undoStack.at(-1)
    if (!previous) return
    setUndoStack((stack) => stack.slice(0, -1))
    setRedoStack((stack) => [...stack.slice(-(MAX_HISTORY - 1)), cloneTable(table)])
    onChange(cloneTable(previous))
    setNotice('已撤销')
  }, [onChange, table, undoStack])

  const redo = useCallback(() => {
    const next = redoStack.at(-1)
    if (!next) return
    setRedoStack((stack) => stack.slice(0, -1))
    setUndoStack((stack) => [...stack.slice(-(MAX_HISTORY - 1)), cloneTable(table)])
    onChange(cloneTable(next))
    setNotice('已重做')
  }, [onChange, redoStack, table])

  const updateStyle = useCallback(
    (patch: Partial<CellStyle>) => {
      const baseTable = tableRef.current
      const nextStyles = { ...(baseTable.cell_styles ?? {}) }
      const nextPatch: Partial<CellStyle> =
        patch.font_size !== undefined
          ? { ...patch, font_size_locked: true }
          : patch
      for (let row = selected.top; row <= selected.bottom; row += 1) {
        for (let col = selected.left; col <= selected.right; col += 1) {
          const key = cellKey(row, col)
          const merged = { ...(nextStyles[key] ?? {}), ...nextPatch }
          nextStyles[key] = Object.fromEntries(
            Object.entries(merged).filter(([, value]) => value !== undefined && value !== ''),
          ) as CellStyle
        }
      }
      persist({ ...baseTable, cell_styles: nextStyles })
    },
    [persist, selected],
  )

  const applySelectedColor = useCallback(
    (command: 'foreColor' | 'hiliteColor', value: string) => {
      if (editingRef.current) {
        applyInlineFormat(command, value || '#000000')
        return
      }
      updateStyle(
        command === 'foreColor'
          ? { color: value || undefined }
          : { background: value || undefined },
      )
      setNotice(
        value
          ? command === 'foreColor'
            ? '已修改所选单元格字体颜色'
            : '已修改所选单元格填充颜色'
          : '已恢复自动颜色',
      )
    },
    [applyInlineFormat, updateStyle],
  )

  const applyNoBorder = useCallback(() => {
    updateStyle({ border: 'none' })
    setNotice('已将所选区域设为无框线')
  }, [updateStyle])

  const resetStyle = useCallback(() => {
    const nextStyles = { ...(table.cell_styles ?? {}) }
    for (let row = selected.top; row <= selected.bottom; row += 1) {
      for (let col = selected.left; col <= selected.right; col += 1) {
        delete nextStyles[cellKey(row, col)]
      }
    }
    persist({
      ...table,
      cell_styles: Object.keys(nextStyles).length ? nextStyles : undefined,
    })
    setNotice('已恢复默认格式')
  }, [persist, selected, table])

  const insertRow = useCallback(
    (below: boolean) => {
      const at = clamp(current.row + (below ? 1 : 0), 0, rows.length)
      const nextRows = rows.map((row) => [...row])
      nextRows.splice(at, 0, Array(width).fill(''))
      const heights = rowHeightsFor(table, rows.length)
      heights.splice(at, 0, DEFAULT_ROW_HEIGHT)
      persist({
        ...table,
        rows: nextRows,
        ...(table.row_heights
          ? { row_heights: heights }
          : { source_row_heights: heights }),
        header_rows: headerRows.map((row) => (row >= at ? row + 1 : row)),
        spans: adjustSpansOnInsert(table.spans, 'row', at),
        cell_styles: adjustStylesOnInsert(table.cell_styles, 'row', at),
        cell_html: adjustCellHtmlOnInsert(table.cell_html, 'row', at),
      })
      placeSelection({ row: at, col: current.col })
      setNotice('已插入行')
    },
    [current.col, current.row, headerRows, persist, placeSelection, rows, table, width],
  )

  const insertColumn = useCallback(
    (right: boolean) => {
      const at = clamp(current.col + (right ? 1 : 0), 0, width)
      const nextRows = rows.map((row) => {
        const next = [...row]
        next.splice(at, 0, '')
        return next
      })
      const widths = columnWidthsFor(table, width)
      widths.splice(at, 0, DEFAULT_COLUMN_WIDTH)
      persist({
        ...table,
        rows: nextRows,
        column_widths: widths,
        spans: adjustSpansOnInsert(table.spans, 'column', at),
        cell_styles: adjustStylesOnInsert(table.cell_styles, 'column', at),
        cell_html: adjustCellHtmlOnInsert(table.cell_html, 'column', at),
      })
      placeSelection({ row: current.row, col: at })
      setNotice('已插入列')
    },
    [current.col, current.row, persist, placeSelection, rows, table, width],
  )

  const deleteRows = useCallback(() => {
    const remove = new Set<number>()
    for (let row = selected.top; row <= selected.bottom; row += 1) remove.add(row)
    let nextRows = rows.filter((_, index) => !remove.has(index))
    if (!nextRows.length) nextRows = [Array(width).fill('')]
    let cursor = 0
    const mapping = new Map<number, number>()
    rows.forEach((_, index) => {
      if (!remove.has(index)) {
        mapping.set(index, cursor)
        cursor += 1
      }
    })
    const heights = rowHeightsFor(table, rows.length).filter((_, index) => !remove.has(index))
    if (!heights.length) heights.push(DEFAULT_ROW_HEIGHT)
    persist({
      ...table,
      rows: nextRows,
      ...(table.row_heights
        ? { row_heights: heights }
        : { source_row_heights: heights }),
      header_rows: headerRows
        .map((row) => mapping.get(row))
        .filter((row): row is number => row !== undefined),
      spans: adjustSpansOnDelete(table.spans, 'row', selected.top, selected.bottom),
      cell_styles: adjustStylesOnDelete(table.cell_styles, 'row', selected.top, selected.bottom),
      cell_html: adjustCellHtmlOnDelete(table.cell_html, 'row', selected.top, selected.bottom),
    })
    placeSelection({ row: Math.min(selected.top, nextRows.length - 1), col: current.col })
    setNotice('已删除所选行')
  }, [current.col, headerRows, persist, placeSelection, rows, selected, table, width])

  const deleteColumns = useCallback(() => {
    if (selected.right - selected.left + 1 >= width) return
    const nextRows = rows.map((row) =>
      row.filter((_, index) => index < selected.left || index > selected.right),
    )
    const widths = columnWidthsFor(table, width).filter(
      (_, index) => index < selected.left || index > selected.right,
    )
    persist({
      ...table,
      rows: nextRows,
      column_widths: widths,
      spans: adjustSpansOnDelete(table.spans, 'column', selected.left, selected.right),
      cell_styles: adjustStylesOnDelete(table.cell_styles, 'column', selected.left, selected.right),
      cell_html: adjustCellHtmlOnDelete(
        table.cell_html,
        'column',
        selected.left,
        selected.right,
      ),
    })
    placeSelection({ row: current.row, col: Math.min(selected.left, widths.length - 1) })
    setNotice('已删除所选列')
  }, [current.row, persist, placeSelection, rows, selected, table, width])

  const toggleHeader = useCallback(() => {
    const row = current.row
    const next = headerRows.includes(row)
      ? headerRows.filter((value) => value !== row)
      : [...headerRows, row].sort((left, right) => left - right)
    persist({ ...table, header_rows: next })
    setNotice(next.includes(row) ? '已设为表头' : '已取消表头')
  }, [current.row, headerRows, persist, table])

  const mergeSelection = useCallback(() => {
    const baseTable = tableRef.current
    const baseRows = normalizeRows(baseTable.rows)
    const baseSpanInfo = spanMaps(baseTable)
    if (selected.top === selected.bottom && selected.left === selected.right) {
      setNotice('请先选择两个或更多单元格')
      return
    }
    const conflicts = (baseTable.spans ?? []).filter((span) =>
      spanIntersectsBounds(span, selected),
    )
    if (conflicts.some((span) => !spanMatchesBounds(span, selected))) {
      setNotice('不能与已有合并单元格部分重叠，请重新选择')
      return
    }
    if (conflicts.some((span) => spanMatchesBounds(span, selected))) {
      setNotice('所选单元格已经合并')
      return
    }

    const values: string[] = []
    const htmlParts: string[] = []
    const nextRows = baseRows.map((row) => [...row])
    const nextCellHtml = { ...(baseTable.cell_html ?? {}) }
    for (let row = selected.top; row <= selected.bottom; row += 1) {
      for (let col = selected.left; col <= selected.right; col += 1) {
        if (baseSpanInfo.covered.has(cellKey(row, col))) continue
        const value = nextRows[row]?.[col] ?? ''
        if (value !== '') {
          values.push(value)
          htmlParts.push(richHtmlForCell(baseTable, row, col))
        }
        delete nextCellHtml[cellKey(row, col)]
        nextRows[row][col] = ''
      }
    }
    nextRows[selected.top][selected.left] = values.join('\n')
    const combinedHtml = htmlParts.join('<br>')
    if (hasRichFormattingHtml(combinedHtml)) {
      nextCellHtml[cellKey(selected.top, selected.left)] =
        sanitizeRichHtml(combinedHtml)
    }
    persist({
      ...baseTable,
      rows: nextRows,
      cell_html: Object.keys(nextCellHtml).length ? nextCellHtml : undefined,
      spans: [
        ...(baseTable.spans ?? []),
        {
          r: selected.top,
          c: selected.left,
          rs: selected.bottom - selected.top + 1,
          cs: selected.right - selected.left + 1,
        },
      ],
    })
    const point = { row: selected.top, col: selected.left }
    setSelection({ anchor: point, focus: point })
    setNotice('已合并所选单元格')
  }, [persist, selected])

  const unmergeSelection = useCallback(() => {
    const baseTable = tableRef.current
    const remaining = (baseTable.spans ?? []).filter(
      (span) => !spanIntersectsBounds(span, selected),
    )
    if (remaining.length === (baseTable.spans ?? []).length) {
      setNotice('所选区域没有合并单元格')
      return
    }
    persist({ ...baseTable, spans: remaining.length ? remaining : undefined })
    setNotice('已取消合并')
  }, [persist, selected])

  const startResize = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      axis: 'row' | 'column',
      index: number,
      startValue: number,
    ) => {
      event.preventDefault()
      event.stopPropagation()
      const startPointer = axis === 'row' ? event.clientY : event.clientX
      let finalValue = startValue
      const min = axis === 'row' ? MIN_ROW_HEIGHT : MIN_COLUMN_WIDTH
      const max = axis === 'row' ? MAX_ROW_HEIGHT : MAX_COLUMN_WIDTH
      const move = (moveEvent: PointerEvent) => {
        const pointer = axis === 'row' ? moveEvent.clientY : moveEvent.clientX
        finalValue = clamp(startValue + pointer - startPointer, min, max)
        setSizePreview({ axis, index, value: finalValue })
      }
      const finish = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', finish)
        setSizePreview(null)
        if (Math.abs(finalValue - startValue) < 1) return
        const baseTable = tableRef.current
        const baseRows = normalizeRows(baseTable.rows)
        const baseWidth = tableWidth(baseRows)
        if (axis === 'column') {
          const widths = columnWidthsFor(baseTable, baseWidth)
          widths[index] = finalValue
          persist({ ...baseTable, column_widths: widths })
        } else {
          const heights = rowHeightsFor(baseTable, baseRows.length)
          heights[index] = finalValue
          persist({ ...baseTable, row_heights: heights })
        }
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', finish)
      window.addEventListener('pointercancel', finish)
    },
    [persist],
  )

  const fitColumn = useCallback(
    (index: number) => {
      const baseTable = tableRef.current
      const baseRows = normalizeRows(baseTable.rows)
      const baseWidth = tableWidth(baseRows)
      const measured = Math.max(
        80,
        ...baseRows.map((row) => {
          const longest = Math.max(
            ...String(row[index] ?? '')
              .split('\n')
              .map((line) => line.length),
          )
          return clamp(longest * 7.4 + 34, MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
        }),
      )
      const widths = columnWidthsFor(baseTable, baseWidth)
      widths[index] = Math.ceil(measured)
      persist({ ...baseTable, column_widths: widths })
    },
    [persist],
  )

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (editingRef.current) return
    const command = event.ctrlKey || event.metaKey
    if (command && event.key.toLowerCase() === 's') {
      event.preventDefault()
      saveEditing()
      return
    }
    if (command && event.key.toLowerCase() === 'b') {
      event.preventDefault()
      applyInlineFormat('bold')
      return
    }
    if (command && event.key.toLowerCase() === 'i') {
      event.preventDefault()
      applyInlineFormat('italic')
      return
    }
    if (command && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
      return
    }
    if (command && event.key.toLowerCase() === 'y') {
      event.preventDefault()
      redo()
      return
    }
    if (command && event.key.toLowerCase() === 'c') {
      event.preventDefault()
      void copySelection()
      return
    }
    if (command && event.key.toLowerCase() === 'x') {
      event.preventDefault()
      void cutSelection()
      return
    }
    if (command && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      setSelection({
        anchor: { row: 0, col: 0 },
        focus: { row: rows.length - 1, col: width - 1 },
      })
      return
    }
    switch (event.key) {
      case 'ArrowUp':
        event.preventDefault()
        moveSelection(-1, 0, event.shiftKey)
        return
      case 'ArrowDown':
        event.preventDefault()
        moveSelection(1, 0, event.shiftKey)
        return
      case 'ArrowLeft':
        event.preventDefault()
        moveSelection(0, -1, event.shiftKey)
        return
      case 'ArrowRight':
        event.preventDefault()
        moveSelection(0, 1, event.shiftKey)
        return
      case 'Tab':
        event.preventDefault()
        moveSelection(0, event.shiftKey ? -1 : 1)
        return
      case 'Enter':
        event.preventDefault()
        moveSelection(event.shiftKey ? -1 : 1, 0)
        return
      case 'F2':
        event.preventDefault()
        startEditing(current)
        return
      case 'Delete':
      case 'Backspace':
        event.preventDefault()
        clearSelection()
        return
      default:
        if (!command && !event.altKey && event.key.length === 1) {
          event.preventDefault()
          startEditing(current, event.key)
        }
    }
  }

  const currentSpan = (table.spans ?? []).find((span) =>
    spanIntersectsBounds(span, {
      top: current.row,
      bottom: current.row,
      left: current.col,
      right: current.col,
    }),
  )
  const selectionStart = address({ row: selected.top, col: selected.left })
  const selectionEnd = address({ row: selected.bottom, col: selected.right })
  const selectionLabel = currentSpan
    ? `${address({ row: currentSpan.r, col: currentSpan.c })}:${address({
        row: currentSpan.r + currentSpan.rs - 1,
        col: currentSpan.c + currentSpan.cs - 1,
      })}`
    : selected.top === selected.bottom && selected.left === selected.right
      ? selectionStart
      : `${selectionStart}:${selectionEnd}`
  const intersectingSpans = (table.spans ?? []).filter((span) =>
    spanIntersectsBounds(span, selected),
  )
  const canMerge =
    !(selected.top === selected.bottom && selected.left === selected.right) &&
    !intersectingSpans.length
  const canUnmerge = intersectingSpans.length > 0
  const currentStyle = table.cell_styles?.[cellKey(current.row, current.col)] ?? {}

  return (
    <section className="sheet-editor" data-table-id={table.id}>
      <header className="sheet-editor-head">
        <div className="sheet-editor-title">
          {dragHandle}
          <Table2 size={15} />
          <strong>工作表 {tableNumber}</strong>
          <code>{selectionLabel}</code>
          <span>
            {rows.length} × {width}
            {table.spans?.length ? ` · ${table.spans.length} 处合并` : ''}
            {notice ? ` · ${notice}` : ''}
          </span>
        </div>
        <div className="sheet-tools">
          <ToolButton label="撤销 Ctrl+Z" disabled={!undoStack.length} onClick={undo}>
            <Undo2 size={13} />
          </ToolButton>
          <ToolButton label="重做 Ctrl+Y" disabled={!redoStack.length} onClick={redo}>
            <Redo2 size={13} />
          </ToolButton>
          <ToolButton label="复制 Ctrl+C" onClick={() => void copySelection()}>
            <Copy size={13} />
          </ToolButton>
          <ToolButton label="剪切 Ctrl+X" onClick={() => void cutSelection()}>
            <Scissors size={13} />
          </ToolButton>
          <ToolButton
            label="粘贴 Ctrl+V"
            onClick={async () => {
              if (!navigator.clipboard?.readText) {
                setNotice('请按 Ctrl+V 粘贴')
                return
              }
              try {
                applyPaste(await navigator.clipboard.readText())
              } catch {
                setNotice('请按 Ctrl+V 粘贴')
              }
            }}
          >
            <ClipboardPaste size={13} />
          </ToolButton>
          <span className="sheet-tool-divider" />
          <ToolButton label="上方插入行" onClick={() => insertRow(false)}>
            <Rows3 size={13} />
            <ArrowUp size={9} />
          </ToolButton>
          <ToolButton label="下方插入行" onClick={() => insertRow(true)}>
            <Rows3 size={13} />
            <ArrowDown size={9} />
          </ToolButton>
          <ToolButton label="删除所选行" onClick={deleteRows}>
            <Rows3 size={13} />
            <Trash2 size={9} />
          </ToolButton>
          <ToolButton label="左侧插入列" onClick={() => insertColumn(false)}>
            <Columns3 size={13} />
            <ArrowLeft size={9} />
          </ToolButton>
          <ToolButton label="右侧插入列" onClick={() => insertColumn(true)}>
            <Columns3 size={13} />
            <ArrowRight size={9} />
          </ToolButton>
          <ToolButton
            label="删除所选列"
            disabled={selected.right - selected.left + 1 >= width}
            onClick={deleteColumns}
          >
            <Columns3 size={13} />
            <Trash2 size={9} />
          </ToolButton>
          <span className="sheet-tool-divider" />
          <ToolButton
            label="合并所选单元格"
            disabled={!canMerge}
            onClick={mergeSelection}
          >
            <Combine size={13} />
            合并
          </ToolButton>
          <ToolButton
            label="取消合并"
            disabled={!canUnmerge}
            onClick={unmergeSelection}
          >
            <Split size={13} />
            拆分
          </ToolButton>
          <span className="sheet-tool-divider" />
          <ToolButton label="切换当前行表头" onClick={toggleHeader}>
            <Table2 size={13} />
            表头
          </ToolButton>
          <ToolButton label="删除整张表" onClick={onDelete}>
            <Trash2 size={13} className="danger" />
          </ToolButton>
        </div>
      </header>

      <div className="sheet-format-bar">
        <select
          value={currentStyle.font_family ?? 'Microsoft YaHei'}
          onChange={(event) => updateStyle({ font_family: event.target.value })}
          title="字体"
        >
          {!FONT_OPTIONS.includes(currentStyle.font_family ?? '') && currentStyle.font_family && (
            <option value={currentStyle.font_family}>{currentStyle.font_family}</option>
          )}
          {FONT_OPTIONS.map((font) => (
            <option value={font} key={font}>
              {font}
            </option>
          ))}
        </select>
        <select
          value={currentStyle.font_size ?? 11}
          onChange={(event) => updateStyle({ font_size: Number(event.target.value) })}
          title="字号"
        >
          {[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28].map((size) => (
            <option value={size} key={size}>
              {size}
            </option>
          ))}
        </select>
        <ToolButton
          label="加粗 Ctrl+B"
          active={editing ? inlineFormat.bold : Boolean(currentStyle.bold)}
          preserveFocus
          onClick={() => applyInlineFormat('bold')}
        >
          <Bold size={14} />
        </ToolButton>
        <ToolButton
          label="斜体 Ctrl+I"
          active={editing ? inlineFormat.italic : Boolean(currentStyle.italic)}
          preserveFocus
          onClick={() => applyInlineFormat('italic')}
        >
          <Italic size={14} />
        </ToolButton>
        <ColorPalette
          label={editing ? '选中文字颜色' : '所选单元格字体颜色'}
          currentColor={
            (editing ? inlineFormat.color : color(currentStyle.color)) ??
            (headerRows.includes(current.row) ? '#ffffff' : '#1b2b3b')
          }
          onSelect={(value) => applySelectedColor('foreColor', value)}
        >
          <Type size={13} />
        </ColorPalette>
        <ColorPalette
          label={editing ? '选中文字填充颜色' : '所选单元格填充颜色'}
          currentColor={
            (editing ? inlineFormat.background : color(currentStyle.background)) ??
            (headerRows.includes(current.row) ? '#0b4c91' : '#ffffff')
          }
          onSelect={(value) => applySelectedColor('hiliteColor', value)}
        >
          <PaintBucket size={13} />
        </ColorPalette>
        <span className="sheet-tool-divider" />
        {(
          [
            ['left', AlignLeft, '左对齐'],
            ['center', AlignCenter, '居中'],
            ['right', AlignRight, '右对齐'],
          ] as const
        ).map(([align, Icon, label]) => (
          <ToolButton
            key={align}
            label={label}
            onClick={() => updateStyle({ align: align as CellHorizontalAlign })}
          >
            <Icon size={14} />
          </ToolButton>
        ))}
        <ToolButton
          label={editing ? '清除选中文字格式' : '恢复单元格默认格式'}
          preserveFocus={Boolean(editing)}
          onClick={() => {
            if (editingRef.current) clearInlineFormat()
            else resetStyle()
          }}
        >
          <RotateCcw size={13} />
        </ToolButton>
        <ToolButton label="设置所选区域无框线" onClick={applyNoBorder}>
          <SquareDashed size={13} /> 无框线
        </ToolButton>
        <span className="sheet-selection-hint">
          选中文字改文字格式；选中单元格或整行可改颜色/框线 · Ctrl+S 保存
        </span>
      </div>

      <div className="sheet-formula-bar">
        <code>{selectionLabel}</code>
        <span>fx</span>
        <input
          value={rows[current.row]?.[current.col] ?? ''}
          onChange={(event) => setCellValue(current, event.target.value)}
          placeholder="当前单元格内容"
        />
      </div>

      <div className="sheet-grid-scroll">
        <div
          ref={gridRef}
          className="sheet-grid"
          role="grid"
          tabIndex={0}
          aria-label={`电子表格 ${tableNumber}`}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            if (editingRef.current) return
            event.preventDefault()
            event.stopPropagation()
            applyPaste(event.clipboardData.getData('text/plain'))
          }}
          onPointerUp={() => {
            draggingRef.current = false
            dragMovedRef.current = false
            pointerDownRef.current = null
          }}
        >
          <table>
            <thead>
              <tr>
                <th
                  className="sheet-corner"
                  onClick={() =>
                    setSelection({
                      anchor: { row: 0, col: 0 },
                      focus: { row: rows.length - 1, col: width - 1 },
                    })
                  }
                  title="全选"
                >
                  ◢
                </th>
                {Array.from({ length: width }, (_, col) => (
                  <th
                    key={col}
                    className={`sheet-column-head ${
                      col >= selected.left && col <= selected.right ? 'is-selected' : ''
                    }`}
                    style={{ width: columnWidths[col], minWidth: columnWidths[col] }}
                    onClick={() =>
                      setSelection({
                        anchor: { row: 0, col },
                        focus: { row: rows.length - 1, col },
                      })
                    }
                  >
                    {columnLabel(col)}
                    <span
                      className="sheet-column-resizer"
                      onPointerDown={(event) =>
                        startResize(event, 'column', col, columnWidths[col])
                      }
                      onDoubleClick={(event) => {
                        event.stopPropagation()
                        fitColumn(col)
                      }}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((_row, rowIndex) => (
                <tr key={rowIndex} style={{ height: rowHeights[rowIndex] }}>
                  <th
                    className={`sheet-row-head ${
                      rowIndex >= selected.top && rowIndex <= selected.bottom ? 'is-selected' : ''
                    }`}
                    onClick={() =>
                      setSelection({
                        anchor: { row: rowIndex, col: 0 },
                        focus: { row: rowIndex, col: width - 1 },
                      })
                    }
                  >
                    {rowIndex + 1}
                    <span
                      className="sheet-row-resizer"
                      onPointerDown={(event) =>
                        startResize(event, 'row', rowIndex, rowHeights[rowIndex])
                      }
                    />
                  </th>
                  {Array.from({ length: width }, (_, col) => {
                    if (spanInfo.covered.has(cellKey(rowIndex, col))) return null
                    const span = spanInfo.anchors.get(cellKey(rowIndex, col))
                    const active = samePoint(current, { row: rowIndex, col })
                    const isSelected = insideBounds(selected, rowIndex, col)
                    const header = headerRows.includes(rowIndex)
                    const editingCell = samePoint(editing, { row: rowIndex, col })
                    const style = effectiveReportCellStyle(
                      table,
                      variant,
                      rowIndex,
                      col,
                      header,
                    )
                    const noBorder = cellHasNoBorder(table, rowIndex, col)
                    const aboveHeader = rowIndex < firstHeaderRow(table)
                    const backgroundColor =
                      color(style.background) ?? (header ? '#0b4c91' : '#ffffff')
                    const textColor = color(style.color) ?? (header ? '#ffffff' : '#1b2b3b')
                    const bold = style.bold ?? header
                    const cellStyle: CSSProperties = {
                      width: columnWidths[col],
                      minWidth: columnWidths[col],
                      maxWidth: columnWidths[col],
                      height: rowHeights[rowIndex],
                      backgroundColor,
                      color: textColor,
                      fontWeight: bold ? 700 : 400,
                      fontStyle: style.italic ? 'italic' : 'normal',
                      fontFamily:
                        style.font_family ?? '"Microsoft YaHei", "微软雅黑", sans-serif',
                      fontSize: `${style.font_size ?? 11}px`,
                      textAlign:
                        style.align ?? (header ? 'center' : aboveHeader ? 'right' : 'left'),
                      border: noBorder ? 'none' : undefined,
                    }
                    return (
                      <td
                        key={col}
                        data-grid-cell={`${rowIndex}-${col}`}
                        colSpan={span && span.cs > 1 ? span.cs : undefined}
                        rowSpan={span && span.rs > 1 ? span.rs : undefined}
                        style={cellStyle}
                        className={`${isSelected ? 'is-selected' : ''} ${
                          active ? 'is-focused' : ''
                        }`}
                        onPointerDown={(event) => {
                          if (event.button !== 0) return
                          if (
                            (event.target as HTMLElement | null)?.closest(
                              '.sheet-cell-editor',
                            )
                          ) {
                            return
                          }
                          gridRef.current?.focus()
                          if (event.shiftKey) {
                            setSelection((previous) => ({
                              anchor: previous.anchor,
                              focus: { row: rowIndex, col },
                            }))
                            return
                          }
                          setSelection({
                            anchor: { row: rowIndex, col },
                            focus: { row: rowIndex, col },
                          })
                          draggingRef.current = true
                          dragMovedRef.current = false
                          pointerDownRef.current = {
                            point: { row: rowIndex, col },
                            x: event.clientX,
                            y: event.clientY,
                            shiftKey: event.shiftKey,
                          }
                        }}
                        onPointerEnter={() => {
                          if (!draggingRef.current) return
                          dragMovedRef.current = true
                          setSelection((previous) => ({
                            anchor: previous.anchor,
                            focus: { row: rowIndex, col },
                          }))
                        }}
                        onPointerUp={(event) => {
                          if (event.button !== 0) return
                          const pointer = pointerDownRef.current
                          const shouldEdit =
                            Boolean(pointer) &&
                            !dragMovedRef.current &&
                            !pointer?.shiftKey &&
                            samePoint(pointer?.point ?? null, {
                              row: rowIndex,
                              col,
                            })
                          draggingRef.current = false
                          pointerDownRef.current = null
                          dragMovedRef.current = false
                          if (shouldEdit && pointer) {
                            startEditing(
                              { row: rowIndex, col },
                              undefined,
                              { x: pointer.x, y: pointer.y },
                            )
                          }
                        }}
                      >
                        {editingCell ? (
                          <div
                            ref={editorRef}
                            className="sheet-cell-content sheet-cell-editor"
                            data-cell={`${rowIndex}-${col}`}
                            contentEditable
                            suppressContentEditableWarning
                            spellCheck={false}
                            role="textbox"
                            aria-multiline="true"
                            onInput={(event) => {
                              syncEditorDraft(event.currentTarget)
                            }}
                            onMouseUp={() => syncEditorDraft()}
                            onKeyUp={() => syncEditorDraft()}
                            onBlur={() => {
                              if (cancelEditRef.current) {
                                cancelEditRef.current = false
                                return
                              }
                              finishEditing()
                            }}
                            onPaste={(event) => {
                              event.preventDefault()
                              event.stopPropagation()
                              insertPlainText(
                                event.clipboardData.getData('text/plain'),
                              )
                              syncEditorDraft(editorRef.current)
                            }}
                            onKeyDown={(event) => {
                              const command = event.ctrlKey || event.metaKey
                              const key = event.key.toLowerCase()
                              if (command && key === 's') {
                                event.preventDefault()
                                event.stopPropagation()
                                syncEditorDraft(editorRef.current)
                                saveEditing()
                                return
                              }
                              if (command && key === 'b') {
                                event.preventDefault()
                                applyInlineFormat('bold')
                                return
                              }
                              if (command && key === 'i') {
                                event.preventDefault()
                                applyInlineFormat('italic')
                                return
                              }
                              if (event.key === 'Escape') {
                                event.preventDefault()
                                event.stopPropagation()
                                cancelEditRef.current = true
                                finishEditing(undefined, true)
                              } else if (event.key === 'Tab') {
                                event.preventDefault()
                                event.stopPropagation()
                                finishEditing({
                                  row: rowIndex,
                                  col: clamp(col + (event.shiftKey ? -1 : 1), 0, width - 1),
                                })
                              }
                            }}
                          />
                        ) : (
                          <SheetRichContent
                            html={richHtmlForCell(table, rowIndex, col)}
                          />
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <footer className="sheet-editor-foot">
        <span>Excel 风格选区、格式与行列操作会随页面保存。</span>
        <span>Ctrl+B 加粗 · Ctrl+C/V/X · Ctrl+Z/Y</span>
      </footer>
    </section>
  )
}
