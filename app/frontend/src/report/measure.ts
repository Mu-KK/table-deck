import type { Asset, CellStyle, FlexibleTable, Page, TableSpan } from '../types'
import { richHtmlForCell, setRichHtml } from '../lib/richText'

export const SLIDE_WIDTH = 1280
export const SLIDE_HEIGHT = 720
export const CONTENT_WIDTH = 1152
export const CONTENT_HEIGHT = 520
export const FLOW_GAP = 10

const FONT_LADDER = [16, 15, 14, 13, 12.5, 12, 11.5, 11, 10.5, 10]
const TEXT_FONT_LADDER = [14, 13, 12.5, 12, 11.5, 10.5, 9.5, 8.5]
const BASE_FONT = 10.5
const MIN_TABLE_FONT = 10
const MAX_TABLE_FONT = 16
const SOURCE_FONT_BASE = 10
const MAX_ROW_GROWTH = 2
const MAX_ROW_HEIGHT = 64
const MIN_CONTINUED_BODY_ROWS = 3
const MIN_IMAGE_HEIGHT = 110
const TABLE_BORDER = 0
const SUMMARY_FULL_SCORE_BACKGROUND = 'D9D9D9'
const SUMMARY_VENDOR_COLOR = '0000FF'
const NUMERIC_CELL_PATTERN =
  /^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:%?)$/
// Browser table layout differs slightly from the detached measurement table
// when percentages, long header labels and collapsed borders interact. Keep a
// small safety band so a measured placement never clips a rendered row.
const TABLE_RENDER_SLACK = 18

export type TableVariant =
  | 'default'
  | 'schedule'
  | 'supplier'
  | 'scoring'
  | 'summary'

export interface TableGeometry {
  padInline: number
  padBlock: number
  lineHeight: number
  maxCellWidth: number
}

const GEOMETRY: Record<TableVariant, TableGeometry> = {
  default: { padInline: 0.34, padBlock: 0.16, lineHeight: 1.26, maxCellWidth: 430 },
  schedule: { padInline: 0.34, padBlock: 0.16, lineHeight: 1.26, maxCellWidth: 470 },
  supplier: { padInline: 0.3, padBlock: 0.1, lineHeight: 1.24, maxCellWidth: 470 },
  scoring: { padInline: 0.32, padBlock: 0.14, lineHeight: 1.26, maxCellWidth: 400 },
  summary: { padInline: 0.34, padBlock: 0.16, lineHeight: 1.26, maxCellWidth: 470 },
}

export interface ReportBlockSpec {
  key: string
  /** Stable source content key retained when a table is split across pages. */
  sourceKey?: string
  kind: 'table' | 'text' | 'asset'
  table?: FlexibleTable
  /** Page-level table style retained for measuring and rendering the same cells. */
  variant?: TableVariant
  /** Original page/table identity, retained when a table is split across report pages. */
  sourcePageId?: number
  sourceTableId?: string
  /** Display row index -> source table row index for split tables. */
  sourceRows?: number[]
  text?: string
  asset?: Asset
  imageWidth?: number
  imageAlign?: 'left' | 'center' | 'right'
}

export interface ReportBlockPlacement {
  spec: ReportBlockSpec
  height: number
  tableFont?: number
  textFont?: number
  rowHeights?: number[]
  flex?: boolean
}

export interface ReportFlowPage {
  blocks: ReportBlockPlacement[]
  continued: boolean
}

export interface LayoutOptions {
  /**
   * A final block that must stay below the last body block. Pagination reserves
   * its measured height on the final page so it cannot become an isolated page.
   */
  tail?: ReportBlockSpec
}

interface RowMeasurement {
  headerHeights: number[]
  rowHeights: number[]
  totalHeight: number
}

interface SpanMaps {
  anchors: Map<string, TableSpan>
  covered: Set<string>
}

const VARIANT_NAMES = new Set(['default', 'schedule', 'supplier', 'scoring', 'summary'])

const KNOWN_VARIANTS: Record<string, TableVariant> = {
  budget_release: 'schedule',
  schedule: 'schedule',
  supplier_info: 'supplier',
  equipment_scoring: 'scoring',
  summary: 'summary',
}

function variantFromTable(table: FlexibleTable | undefined): TableVariant | null {
  if (!table) return null
  const headerRows = new Set(table.header_rows?.length ? table.header_rows : [0])
  const headerCells = table.rows
    .filter((_, index) => headerRows.has(index))
    .flat()
    .map((cell) => String(cell ?? '').normalize('NFKC').trim().toLowerCase())
  const joined = headerCells.join('|')
  if (/full\s*score|满分|最高分/.test(joined)) return 'summary'
  if (/criteria|score|评分|评估项/.test(joined) && /remark|备注/.test(joined)) return 'scoring'
  if (/due\s*date|完成时间|交期|计划完成/.test(joined)) return 'schedule'
  return null
}

/**
 * Resolves the presentation style for a page:
 * explicit payload override > known default key > page title > table headers.
 */
export function tableVariantForPage(page: Page | string): TableVariant {
  if (typeof page === 'string') return KNOWN_VARIANTS[page] ?? 'default'
  const override = page.payload?.table_variant
  if (override && VARIANT_NAMES.has(override)) return override as TableVariant
  const key = page.payload?.layout_key ?? page.key
  if (KNOWN_VARIANTS[key]) return KNOWN_VARIANTS[key]
  const title = page.title.normalize('NFKC').toLowerCase()
  if (/schedule|进度|计划/.test(title)) return 'schedule'
  if (/supplier|供应/.test(title)) return 'supplier'
  if (/scor|评分|评估/.test(title)) return 'scoring'
  if (/summary|总结|汇总/.test(title)) return 'summary'
  if (/budget|预算/.test(title)) return 'schedule'
  const tables = page.payload?.tables ?? []
  for (const table of tables) {
    const detected = variantFromTable(table)
    if (detected) return detected
  }
  return 'default'
}

export function effectiveTableCellFont(
  style: CellStyle | undefined,
  tableFont: number,
): number {
  const sourceFont = Number(style?.font_size)
  if (style?.font_size_locked && Number.isFinite(sourceFont) && sourceFont > 0) {
    return Math.max(MIN_TABLE_FONT, Math.min(MAX_TABLE_FONT, sourceFont))
  }
  const scale =
    Number.isFinite(sourceFont) && sourceFont > 0
      ? sourceFont / SOURCE_FONT_BASE
      : 1
  return Math.max(
    MIN_TABLE_FONT,
    Math.min(MAX_TABLE_FONT, tableFont * scale),
  )
}

function buildSpanMaps(table: FlexibleTable): SpanMaps {
  const anchors = new Map<string, TableSpan>()
  const covered = new Set<string>()
  for (const span of table.spans ?? []) {
    anchors.set(`${span.r}:${span.c}`, span)
    for (let row = span.r; row < span.r + span.rs; row += 1) {
      for (let column = span.c; column < span.c + span.cs; column += 1) {
        if (row !== span.r || column !== span.c) covered.add(`${row}:${column}`)
      }
    }
  }
  return { anchors, covered }
}

function tableColumns(table: FlexibleTable): number {
  return Math.max(1, ...table.rows.map((row) => row.length))
}

interface SummaryScoreLayout {
  fullScoreColumn: number
  scoreRows: Set<number>
  vendorColumns: Set<number>
}

const FULL_SCORE_HEADERS = new Set([
  'fullscore',
  'fullmarks',
  'maxscore',
  'maximumscore',
  'scoremax',
  'totalpossible',
  'score',
  'max',
  'maximum',
  '满分',
  '满分值',
  '最高分',
  '标准分',
  '标准分值',
  '总满分',
])

const NON_VENDOR_HEADERS = new Set([
  'factorysuggestion',
  'factoryrecommendation',
  'factoryadvice',
  'vendorsuggestion',
  'vendorrecommendation',
  'recommendation',
  'recommend',
  'recommended',
  'purchaserecommendation',
  'advice',
  'remark',
  'remarks',
  'note',
  'notes',
  'comment',
  'comments',
  '工厂建议',
  '工厂推荐',
  '厂商建议',
  '厂商推荐',
  '采购建议',
  '供货建议',
  '推荐',
  '建议',
  '推荐供应商',
  '备注',
  '说明',
  '意见',
])

const NEUTRAL_FONT_COLORS = new Set(['000000', '172033', '1B2B3B', '333333'])
const NEUTRAL_BACKGROUNDS = new Set(['', 'FFFFFF', 'FFF'])
const summaryScoreLayoutCache = new WeakMap<FlexibleTable, SummaryScoreLayout | null>()

function normalizeReportLabel(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\s\u00a0\u3000:：'\"“”‘’.,;·*_/\\()[\]{}<>-]+/g, '')
}

function normalizedColor(value: string | undefined): string {
  const raw = String(value ?? '').replace(/^#/, '').toUpperCase()
  return raw.length === 8 ? raw.slice(2) : raw
}

export function isNumericReportCell(value: unknown): boolean {
  const normalized = String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\u2212/g, '-')
    .replace(/\s+/g, '')
  return Boolean(normalized) && NUMERIC_CELL_PATTERN.test(normalized)
}

function summaryScoreLayout(
  table: FlexibleTable,
  variant: TableVariant,
): SummaryScoreLayout | null {
  if (variant !== 'summary') return null
  const cached = summaryScoreLayoutCache.get(table)
  if (cached !== undefined) return cached

  const columns = tableColumns(table)
  const headerRows = new Set(table.header_rows ?? [0])
  let fullScoreColumn = -1
  for (const rowIndex of headerRows) {
    const row = table.rows[rowIndex] ?? []
    for (let column = 0; column < columns; column += 1) {
      if (FULL_SCORE_HEADERS.has(normalizeReportLabel(row[column]))) {
        fullScoreColumn = column
        break
      }
    }
    if (fullScoreColumn >= 0) break
  }
  if (fullScoreColumn < 0) {
    summaryScoreLayoutCache.set(table, null)
    return null
  }

  const scoreHeaderRow =
    table.rows.find((_, index) => headerRows.has(index)) ?? []
  let endColumn = columns
  for (let column = fullScoreColumn + 1; column < columns; column += 1) {
    if (NON_VENDOR_HEADERS.has(normalizeReportLabel(scoreHeaderRow[column]))) {
      endColumn = column
      break
    }
  }

  const vendorColumns = new Set<number>()
  for (let column = fullScoreColumn + 1; column < endColumn; column += 1) {
    vendorColumns.add(column)
  }

  const scoreRows = new Set<number>()
  for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex += 1) {
    if (headerRows.has(rowIndex)) continue
    const row = table.rows[rowIndex] ?? []
    const hasScoreValue =
      isNumericReportCell(row[fullScoreColumn]) ||
      Array.from(vendorColumns).some((column) => isNumericReportCell(row[column]))
    if (hasScoreValue) scoreRows.add(rowIndex)
  }

  const layout =
    scoreRows.size > 0
      ? { fullScoreColumn, scoreRows, vendorColumns }
      : null
  summaryScoreLayoutCache.set(table, layout)
  return layout
}

/**
 * Applies report-only presentation defaults without changing stored workbook
 * data. Explicit cell alignment and non-default colors continue to win.
 */
export function effectiveReportCellStyle(
  table: FlexibleTable,
  variant: TableVariant,
  rowIndex: number,
  column: number,
  isHeader: boolean,
): CellStyle {
  const style: CellStyle = {
    ...(table.cell_styles?.[`${rowIndex}:${column}`] ?? {}),
  }
  const value = table.rows[rowIndex]?.[column] ?? ''
  const headerRows = table.header_rows ?? [0]
  const firstHeaderRow = headerRows.length ? Math.min(...headerRows) : 0

  if (
    !isHeader &&
    rowIndex >= firstHeaderRow &&
    !style.align &&
    isNumericReportCell(value)
  ) {
    style.align = 'center'
  }

  const scoreLayout = summaryScoreLayout(table, variant)
  if (!isHeader && scoreLayout?.scoreRows.has(rowIndex)) {
    if (
      column === scoreLayout.fullScoreColumn &&
      NEUTRAL_BACKGROUNDS.has(normalizedColor(style.background))
    ) {
      style.background = SUMMARY_FULL_SCORE_BACKGROUND
    }
    const vendorColor = normalizedColor(style.color)
    if (
      scoreLayout.vendorColumns.has(column) &&
      isNumericReportCell(value) &&
      (!vendorColor || NEUTRAL_FONT_COLORS.has(vendorColor))
    ) {
      style.color = SUMMARY_VENDOR_COLOR
    }
  }

  return style
}

function columnWidths(table: FlexibleTable, width: number): number[] | null {
  if (!table.column_widths?.length) return null
  const columns = tableColumns(table)
  const values = table.column_widths
    .slice(0, columns)
    .map((value) => Math.max(40, Number(value) || 0))
  while (values.length < columns) values.push(values[values.length - 1] ?? 120)
  const total = values.reduce((sum, value) => sum + value, 0)
  return total > 0 ? values.map((value) => (value / total) * width) : null
}

let measureHost: HTMLDivElement | null = null

function getMeasureHost(): HTMLDivElement {
  if (measureHost?.isConnected) return measureHost
  measureHost = document.createElement('div')
  measureHost.className = 'report-measure-host'
  measureHost.setAttribute('aria-hidden', 'true')
  measureHost.style.cssText =
    'position:fixed;left:-20000px;top:0;width:1280px;height:720px;' +
    'overflow:hidden;visibility:hidden;pointer-events:none;z-index:-1'
  document.body.appendChild(measureHost)
  return measureHost
}

function tableElement(
  table: FlexibleTable,
  variant: TableVariant,
  font: number,
  width: number,
): HTMLTableElement {
  const geometry = GEOMETRY[variant]
  const columns = tableColumns(table)
  const headerRows = new Set(table.header_rows ?? [0])
  const firstHeaderRow = headerRows.size ? Math.min(...headerRows) : 0
  const { anchors, covered } = buildSpanMaps(table)
  const element = document.createElement('table')
  element.style.cssText =
    `width:${width}px;border-collapse:collapse;font-size:${font}px;` +
    `line-height:${geometry.lineHeight};table-layout:auto`
  const widths = columnWidths(table, width)
  if (widths) {
    element.style.tableLayout = 'fixed'
    const group = document.createElement('colgroup')
    for (const value of widths) {
      const column = document.createElement('col')
      column.style.width = `${value.toFixed(2)}px`
      group.appendChild(column)
    }
    element.appendChild(group)
  }
  const body = document.createElement('tbody')
  table.rows.forEach((row, rowIndex) => {
    const tr = document.createElement('tr')
    const rowHeight = Number(table.row_heights?.[rowIndex])
    if (Number.isFinite(rowHeight) && rowHeight > 0) {
      tr.style.height = `${rowHeight}px`
    }
    for (let column = 0; column < columns; column += 1) {
      if (covered.has(`${rowIndex}:${column}`)) continue
      const span = anchors.get(`${rowIndex}:${column}`)
      const cell = document.createElement('td')
      if (span) {
        cell.rowSpan = span.rs
        cell.colSpan = span.cs
      }
      const isHeader = headerRows.has(rowIndex)
      const cellStyle = effectiveReportCellStyle(
        table,
        variant,
        rowIndex,
        column,
        isHeader,
      )
      const cellFont = effectiveTableCellFont(cellStyle, font)
      const background = cellStyle.background
        ? `#${cellStyle.background.replace(/^#/, '')}`
        : isHeader
          ? '#0b4c91'
          : '#ffffff'
      const foreground = cellStyle.color
        ? `#${cellStyle.color.replace(/^#/, '')}`
        : isHeader
          ? '#ffffff'
          : '#172033'
      const border =
        cellStyle.border === 'none' || rowIndex < firstHeaderRow
          ? 'border:0;'
          : 'border:1px solid #d1dce6;'
      cell.style.cssText =
        `${border}padding:${geometry.padBlock}em ${geometry.padInline}em;` +
        `vertical-align:middle;font-size:${cellFont}px;line-height:${geometry.lineHeight};` +
        `font-family:${cellStyle.font_family ?? '"Microsoft YaHei", "微软雅黑", sans-serif'};` +
        `font-weight:${cellStyle.bold ?? isHeader ? 700 : 400};` +
        `font-style:${cellStyle.italic ? 'italic' : 'normal'};` +
        `text-align:${
          cellStyle.align ??
          (isHeader ? 'center' : rowIndex < firstHeaderRow ? 'right' : 'left')
        };` +
        `background:${background};color:${foreground}`
      const inner = document.createElement('div')
      inner.style.cssText =
        `max-width:${geometry.maxCellWidth}px;min-width:2.8em;overflow-wrap:anywhere;` +
        'word-break:break-word;white-space:pre-wrap;' +
        (rowIndex < firstHeaderRow ? 'margin-left:auto;width:max-content;' : '')
      setRichHtml(inner, richHtmlForCell(table, rowIndex, column))
      cell.appendChild(inner)
      tr.appendChild(cell)
    }
    body.appendChild(tr)
  })
  element.appendChild(body)
  return element
}

const measurementCache = new Map<string, RowMeasurement>()

function tableCacheKey(table: FlexibleTable, variant: TableVariant, font: number, width: number) {
  return [
    table.id,
    variant,
    font.toFixed(2),
    Math.round(width),
    table.header_rows?.join(',') ?? '',
    table.column_widths?.map(Math.round).join(',') ?? '',
    table.row_heights?.map(Math.round).join(',') ?? '',
    JSON.stringify(table.cell_styles ?? {}),
    JSON.stringify(table.cell_html ?? {}),
    table.rows.map((row) => row.join('\u001f')).join('\u001e'),
  ].join('|')
}

function measureRows(
  table: FlexibleTable,
  variant: TableVariant,
  font: number,
  width: number,
): RowMeasurement {
  const key = tableCacheKey(table, variant, font, width)
  const cached = measurementCache.get(key)
  if (cached) return cached

  const result: RowMeasurement = { headerHeights: [], rowHeights: [], totalHeight: 0 }
  if (table.rows.length) {
    const host = getMeasureHost()
    const tableNode = tableElement(table, variant, font, width)
    host.replaceChildren(tableNode)
    const headers = new Set(table.header_rows ?? [0])
    Array.from(tableNode.querySelectorAll('tr')).forEach((row, index) => {
      const height = row.getBoundingClientRect().height
      if (headers.has(index)) result.headerHeights.push(height)
      else result.rowHeights.push(height)
    })
    result.totalHeight = tableNode.getBoundingClientRect().height
    host.replaceChildren()
  }
  if (measurementCache.size > 500) measurementCache.clear()
  measurementCache.set(key, result)
  return result
}

export function measureTableHeight(
  table: FlexibleTable,
  variant: TableVariant,
  font: number,
  width = CONTENT_WIDTH,
): number {
  return measureRows(table, variant, font, Math.round(width)).totalHeight
}

function leadingHeaderCount(table: FlexibleTable): number {
  const rows = table.header_rows ?? [0]
  return rows.every((row, index) => row === index) ? rows.length : 0
}

function rowGroupEnds(table: FlexibleTable, leading: number): Map<number, number> {
  const result = new Map<number, number>()
  for (const span of table.spans ?? []) {
    if (span.rs <= 1 || span.r < leading) continue
    const end = Math.min(table.rows.length - 1, span.r + span.rs - 1)
    for (let row = span.r; row <= end; row += 1) {
      result.set(row, Math.max(result.get(row) ?? row, end))
    }
  }
  return result
}

function sliceTable(
  table: FlexibleTable,
  leading: number,
  start: number,
  count: number,
  part: number,
): FlexibleTable {
  const headers = table.rows.slice(0, leading)
  const end = start + count - 1
  const spans = (table.spans ?? []).flatMap((span) => {
    if (span.r < leading) {
      return span.r + span.rs <= leading ? [{ ...span }] : []
    }
    if (span.r < start || span.r > end) return []
    return [{ ...span, r: span.r - start + leading }]
  })
  const columns = tableColumns(table)
  const cellStyles: Record<string, NonNullable<FlexibleTable['cell_styles']>[string]> = {}
  const cellHtml: Record<string, string> = {}
  for (let row = 0; row < leading; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const style = table.cell_styles?.[`${row}:${col}`]
      if (style) cellStyles[`${row}:${col}`] = { ...style }
      const html = table.cell_html?.[`${row}:${col}`]
      if (html) cellHtml[`${row}:${col}`] = html
    }
  }
  for (let offset = 0; offset < count; offset += 1) {
    for (let col = 0; col < columns; col += 1) {
      const style = table.cell_styles?.[`${start + offset}:${col}`]
      if (style) cellStyles[`${leading + offset}:${col}`] = { ...style }
      const html = table.cell_html?.[`${start + offset}:${col}`]
      if (html) cellHtml[`${leading + offset}:${col}`] = html
    }
  }
  return {
    ...table,
    id: `${table.id}-part-${part}`,
    rows: [
      ...headers.map((row) => [...row]),
      ...table.rows.slice(start, start + count).map((row) => [...row]),
    ],
    header_rows: leading ? headers.map((_, index) => index) : table.header_rows,
    spans: spans.length ? spans : undefined,
    row_heights: table.row_heights
      ? [
          ...table.row_heights.slice(0, leading),
          ...table.row_heights.slice(start, start + count),
        ]
      : undefined,
    cell_styles: Object.keys(cellStyles).length ? cellStyles : undefined,
    cell_html: Object.keys(cellHtml).length ? cellHtml : undefined,
  }
}

function rowsThatFit(table: FlexibleTable, measurement: RowMeasurement, capacity: number) {
  const leading = leadingHeaderCount(table)
  const body = table.rows.slice(leading)
  const headerHeight = measurement.headerHeights.reduce((sum, value) => sum + value, 0)
  const available = capacity - headerHeight
  const groupEnds = rowGroupEnds(table, leading)
  let used = 0
  let count = 0
  while (count < body.length) {
    const end = Math.min(
      body.length - 1,
      (groupEnds.get(leading + count) ?? leading + count) - leading,
    )
    let groupHeight = 0
    for (let index = count; index <= end; index += 1) {
      groupHeight += measurement.rowHeights[index] ?? 0
    }
    if (count > 0 && used + groupHeight > available) break
    used += groupHeight
    count = end + 1
  }
  return { leading, count }
}

function splitTable(
  table: FlexibleTable,
  variant: TableVariant,
  font: number,
  width: number,
  capacity: number,
  sourceRows = Array.from({ length: table.rows.length }, (_, index) => index),
): {
  head: FlexibleTable | null
  rest: FlexibleTable | null
  headSourceRows: number[]
  restSourceRows: number[]
} {
  if (!table.rows.length || capacity <= 0) {
    return {
      head: null,
      rest: table,
      headSourceRows: [],
      restSourceRows: sourceRows,
    }
  }
  const measurement = measureRows(table, variant, font, Math.round(width))
  const leading = leadingHeaderCount(table)
  const bodyCount = table.rows.length - leading
  if (bodyCount <= 0) {
    return {
      head: null,
      rest: table,
      headSourceRows: [],
      restSourceRows: sourceRows,
    }
  }
  let { count } = rowsThatFit(table, measurement, capacity)
  const remainingBody = bodyCount - count
  if (
    remainingBody > 0 &&
    remainingBody < MIN_CONTINUED_BODY_ROWS &&
    count > MIN_CONTINUED_BODY_ROWS
  ) {
    let balanced = Math.max(
      MIN_CONTINUED_BODY_ROWS,
      Math.min(count, bodyCount - MIN_CONTINUED_BODY_ROWS),
    )
    while (balanced > MIN_CONTINUED_BODY_ROWS) {
      const boundary = leading + balanced
      const crossesSpan = (table.spans ?? []).some(
        (span) => span.r < boundary && span.r + span.rs > boundary,
      )
      if (!crossesSpan) break
      balanced -= 1
    }
    if (balanced > 0) count = balanced
  }
  if (count <= 0) {
    return {
      head: null,
      rest: table,
      headSourceRows: [],
      restSourceRows: table.rows.map((_, index) => index),
    }
  }
  const head = sliceTable(table, leading, leading, count, 1)
  const rest =
    count >= bodyCount
      ? null
      : sliceTable(table, leading, leading + count, bodyCount - count, 2)
  return {
    head,
    rest,
    headSourceRows: [
      ...sourceRows.slice(0, leading),
      ...sourceRows.slice(leading, leading + count),
    ],
    restSourceRows: [
      ...sourceRows.slice(0, leading),
      ...(rest ? sourceRows.slice(leading + count) : []),
    ],
  }
}

let textHost: HTMLDivElement | null = null

function getTextHost(): HTMLDivElement {
  if (textHost?.isConnected) return textHost
  textHost = document.createElement('div')
  textHost.className = 'report-measure-host'
  textHost.style.cssText =
    'position:fixed;left:-20000px;top:0;width:1280px;height:720px;' +
    'overflow:hidden;visibility:hidden;pointer-events:none;z-index:-1'
  document.body.appendChild(textHost)
  return textHost
}

export function measureTextHeight(value: string, font: number, width: number): number {
  const text = value.replace(/\*\*/g, '')
  if (!text.trim()) return 0
  const host = getTextHost()
  const node = document.createElement('div')
  node.style.cssText =
    `width:${Math.max(40, width - 30)}px;font-size:${font}px;line-height:1.45;` +
    'white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word'
  node.textContent = text
  host.replaceChildren(node)
  const height = Math.ceil(node.getBoundingClientRect().height) + 22
  host.replaceChildren()
  return height
}

function measureBlock(
  spec: ReportBlockSpec,
  variant: TableVariant,
  width: number,
  tableFont: number,
  textFont: number,
): number {
  if (spec.kind === 'table' && spec.table) {
    return (
      measureTableHeight(spec.table, variant, tableFont, width) +
      TABLE_BORDER +
      TABLE_RENDER_SLACK
    )
  }
  if (spec.kind === 'text') return measureTextHeight(spec.text ?? '', textFont, width)
  return 0
}

interface RowFillCapacity {
  index: number
  natural: number
  capacity: number
}

interface TableFillPlan {
  blockIndex: number
  rowHeights: number[]
  capacities: RowFillCapacity[]
  totalCapacity: number
}

function buildTableFillPlan(
  block: ReportBlockPlacement,
  blockIndex: number,
  variant: TableVariant,
  width: number,
): TableFillPlan | null {
  const table = block.spec.table
  if (block.spec.kind !== 'table' || !table || !block.tableFont) return null

  const measurement = measureRows(
    table,
    variant,
    block.tableFont,
    Math.round(width),
  )
  const headerRows = new Set(table.header_rows ?? [0])
  const rowHeights: number[] = []
  const capacities: RowFillCapacity[] = []
  let headerIndex = 0
  let bodyIndex = 0

  table.rows.forEach((row, index) => {
    const natural = headerRows.has(index)
      ? (measurement.headerHeights[headerIndex++] ?? 0)
      : (measurement.rowHeights[bodyIndex++] ?? 0)
    rowHeights.push(natural)
    const explicitHeight = Number(table.row_heights?.[index])
    const empty = row.every((value) => !String(value ?? '').trim())
    if (
      !headerRows.has(index) &&
      !empty &&
      !(Number.isFinite(explicitHeight) && explicitHeight > 0)
    ) {
      const capacity = Math.max(
        0,
        Math.min(MAX_ROW_HEIGHT, natural * MAX_ROW_GROWTH) - natural,
      )
      if (capacity > 0.5) capacities.push({ index, natural, capacity })
    }
  })

  const totalCapacity = capacities.reduce((sum, row) => sum + row.capacity, 0)
  return totalCapacity > 0.5
    ? { blockIndex, rowHeights, capacities, totalCapacity }
    : null
}

function fillPageTables(
  blocks: ReportBlockPlacement[],
  variant: TableVariant,
  width: number,
  available: number,
): ReportBlockPlacement[] {
  if (available <= 0.5) return blocks
  const plans = blocks.flatMap((block, blockIndex) => {
    const plan = buildTableFillPlan(block, blockIndex, variant, width)
    return plan ? [plan] : []
  })
  if (!plans.length) return blocks

  const totalCapacity = plans.reduce((sum, plan) => sum + plan.totalCapacity, 0)
  const fillable = Math.min(available, totalCapacity)
  if (fillable <= 0.5) return blocks

  const next = blocks.slice()
  for (const plan of plans) {
    const tableFill = fillable * (plan.totalCapacity / totalCapacity)
    const rowHeights = [...plan.rowHeights]
    for (const capacity of plan.capacities) {
      const add = tableFill * (capacity.capacity / plan.totalCapacity)
      rowHeights[capacity.index] = capacity.natural + add
    }
    const used = rowHeights.reduce(
      (sum, height, index) =>
        sum + Math.max(0, height - plan.rowHeights[index]),
      0,
    )
    next[plan.blockIndex] = {
      ...next[plan.blockIndex],
      height: next[plan.blockIndex].height + used,
      rowHeights,
    }
  }
  return next
}

function hasContent(spec: ReportBlockSpec): boolean {
  if (spec.kind === 'table') return Boolean(spec.table?.rows.length)
  if (spec.kind === 'text') return Boolean(spec.text?.trim())
  return Boolean(spec.asset)
}

function fitPage(
  blocks: ReportBlockPlacement[],
  variant: TableVariant,
  width: number,
  height: number,
): ReportBlockPlacement[] {
  const images = blocks.filter((block) => block.spec.kind === 'asset')
  if (blocks.length === images.length) return blocks
  for (const tableFont of FONT_LADDER) {
    const textFont =
      TEXT_FONT_LADDER.find((font) => font <= tableFont * 1.2) ??
      TEXT_FONT_LADDER[TEXT_FONT_LADDER.length - 1]
    let contentHeight = 0
    let fixedCount = 0
    const measured = blocks.map((block) => {
      if (block.spec.kind === 'asset') return block
      const blockHeight = measureBlock(block.spec, variant, width, tableFont, textFont)
      contentHeight += blockHeight + (fixedCount ? FLOW_GAP : 0)
      fixedCount += 1
      return {
        ...block,
        height: blockHeight,
        tableFont: block.spec.kind === 'table' ? tableFont : undefined,
        textFont: block.spec.kind === 'text' ? textFont : undefined,
      }
    })
    const imageGap = images.length ? images.length * FLOW_GAP : 0
    if (contentHeight + imageGap + images.length * MIN_IMAGE_HEIGHT <= height + 0.5) {
      const left = Math.max(0, height - contentHeight - imageGap)
      if (!images.length) {
        return fillPageTables(measured, variant, width, left)
      }
      const imageHeight = images.length ? Math.floor(left / images.length) : 0
      return measured.map((block) =>
        block.spec.kind === 'asset'
          ? { ...block, height: imageHeight, flex: true }
          : block,
      )
    }
  }
  return blocks
}

function tryWholePage(
  specs: ReportBlockSpec[],
  variant: TableVariant,
  width: number,
  height: number,
): ReportFlowPage | null {
  if (specs.length > 8) return null
  const imageCount = specs.filter((spec) => spec.kind === 'asset').length
  for (const tableFont of FONT_LADDER) {
    if (tableFont < MIN_TABLE_FONT) break
    const textFont =
      TEXT_FONT_LADDER.find((font) => font <= tableFont * 1.2) ??
      TEXT_FONT_LADDER[TEXT_FONT_LADDER.length - 1]
    let used = 0
    let fixedCount = 0
    const placements: ReportBlockPlacement[] = []
    for (const spec of specs) {
      if (spec.kind === 'asset') {
        placements.push({ spec, height: 0, flex: true })
        continue
      }
      const blockHeight = measureBlock(spec, variant, width, tableFont, textFont)
      used += blockHeight + (fixedCount ? FLOW_GAP : 0)
      fixedCount += 1
      placements.push({
        spec,
        height: blockHeight,
        tableFont: spec.kind === 'table' ? tableFont : undefined,
        textFont: spec.kind === 'text' ? textFont : undefined,
      })
    }
    const imageGaps = imageCount ? imageCount * FLOW_GAP : 0
    if (used + imageGaps + imageCount * MIN_IMAGE_HEIGHT <= height + 0.5) {
      if (!imageCount) {
        return {
          continued: false,
          blocks: fillPageTables(
            placements,
            variant,
            width,
            Math.max(0, height - used),
          ),
        }
      }
      const imageHeight = imageCount
        ? Math.max(MIN_IMAGE_HEIGHT, Math.floor((height - used - imageGaps) / imageCount))
        : 0
      return {
        continued: false,
        blocks: placements.map((block) =>
          block.spec.kind === 'asset' ? { ...block, height: imageHeight } : block,
        ),
      }
    }
  }
  return null
}

export function layoutReportPage(
  specs: ReportBlockSpec[],
  variant: TableVariant,
  width = CONTENT_WIDTH,
  height = CONTENT_HEIGHT,
  options: LayoutOptions = {},
): ReportFlowPage[] {
  const queue = specs.filter(hasContent)
  const tail = options.tail && hasContent(options.tail) ? options.tail : null
  const tailPlacement: ReportBlockPlacement | null = tail
    ? {
        spec: tail,
        height: measureBlock(tail, variant, width, BASE_FONT, BASE_FONT),
        textFont: tail.kind === 'text' ? BASE_FONT : undefined,
      }
    : null
  const tailReserve = tailPlacement ? tailPlacement.height + FLOW_GAP : 0
  const bodyHeight = Math.max(80, height - tailReserve)

  const finish = (flowPages: ReportFlowPage[]) => {
    if (!tailPlacement) return flowPages
    if (!flowPages.length) {
      return [{ blocks: [tailPlacement], continued: false }]
    }
    const finished = flowPages.map((page) => ({
      ...page,
      blocks: [...page.blocks],
    }))
    const last = finished[finished.length - 1]
    last.blocks = fitPage(
      [...last.blocks, tailPlacement],
      variant,
      width,
      height,
    )
    return finished
  }

  if (!queue.length) return finish([])
  const whole = tryWholePage(queue, variant, width, bodyHeight)
  if (whole) return finish([whole])

  const pages: ReportFlowPage[] = []
  let blocks: ReportBlockPlacement[] = []
  let used = 0
  let guard = 0
  const guardLimit = queue.length * 60 + 200

  const flush = () => {
    if (!blocks.length) return
    pages.push({
      blocks: fitPage(blocks, variant, width, bodyHeight),
      continued: pages.length > 0,
    })
    blocks = []
    used = 0
  }

  const push = (block: ReportBlockPlacement) => {
    used += block.height + (blocks.length ? FLOW_GAP : 0)
    blocks.push(block)
  }

  while (queue.length) {
    guard += 1
    if (guard > guardLimit) throw new Error('Report layout did not converge')
    const spec = queue[0]
    if (spec.kind === 'asset') {
      if (!blocks.length) {
        push({ spec, height: bodyHeight, flex: true })
        queue.shift()
        continue
      }
      const available = bodyHeight - used - FLOW_GAP
      const share = Math.min(available, Math.round(bodyHeight * 0.58))
      if (share < MIN_IMAGE_HEIGHT) {
        flush()
        continue
      }
      push({ spec, height: share, flex: true })
      queue.shift()
      continue
    }

    const available = bodyHeight - used - (blocks.length ? FLOW_GAP : 0)
    const natural = measureBlock(spec, variant, width, BASE_FONT, BASE_FONT)
    if (natural <= available + 0.5) {
      push({
        spec,
        height: natural,
        tableFont: spec.kind === 'table' ? BASE_FONT : undefined,
        textFont: spec.kind === 'text' ? BASE_FONT : undefined,
      })
      queue.shift()
      continue
    }

    if (spec.kind === 'table' && spec.table && available > 76) {
      const split = splitTable(
        spec.table,
        variant,
        BASE_FONT,
        width,
        available - TABLE_BORDER,
        spec.sourceRows,
      )
      if (split.head && split.rest && split.rest.rows.length < spec.table.rows.length) {
        const headSpec = {
          ...spec,
          key: `${spec.key}#${split.head.id}`,
          table: split.head,
          sourceRows: split.headSourceRows,
        }
        push({
          spec: headSpec,
          height: measureBlock(headSpec, variant, width, BASE_FONT, BASE_FONT),
          tableFont: BASE_FONT,
        })
        queue[0] = {
          ...spec,
          table: split.rest,
          sourceRows: split.restSourceRows,
        }
        continue
      }
    }

    if (blocks.length) {
      flush()
      continue
    }

    push({
      spec,
      height: Math.min(natural, bodyHeight),
      tableFont: spec.kind === 'table' ? MIN_TABLE_FONT : undefined,
      textFont: spec.kind === 'text' ? 8.5 : undefined,
    })
    queue.shift()
  }
  flush()
  return finish(pages)
}
