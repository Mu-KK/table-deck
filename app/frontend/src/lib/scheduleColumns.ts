import type { CellStyle, FlexibleTable, TableSpan } from '../types'
import type { ReportLocale } from './localization'

type ConversionDirection = 'year_month' | 'cw'

interface CwValue {
  kind: 'cw'
  year: number
  firstWeek: number
  lastWeek: number
}

interface MonthValue {
  kind: 'year_month'
  year: number
  month: number
  day?: number
}

type ParsedDate = CwValue | MonthValue

const DUE_DATE_HEADERS = new Set([
  'duedate',
  'duedata',
  'date',
  'due',
  'targetdate',
  'completiondate',
  'completion',
  'finishdate',
  'finish',
  'requireddate',
  'requiredby',
  'requesteddate',
  'etd',
  'eta',
  '完成时间',
  '完成日期',
  '计划完成',
  '计划完成时间',
  '计划完成日期',
  '预计完成',
  '预计完成时间',
  '预计完成日期',
  '目标日期',
  '需求日期',
  '需求时间',
  '截止日期',
  '到期日',
  '到期时间',
  '交期',
  '进度日期',
])

const LEGACY_AUTO_HEADERS = new Set([
  'yearmonthauto',
  'cwauto',
  '年月自动',
  'cw自动',
])

const CW_PATTERN =
  /^CW[\s/_-]*(\d{1,2})(?:\s*[-~～至]\s*(\d{1,2}))?[\s/_-]+(\d{4})$/i
const MONTH_PATTERN =
  /^(\d{4})(?:[-/.年])\s*(\d{1,2})(?:月)?(?:[-/.日]?\s*(\d{1,2})日?)?$/

function normalizeLabel(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\s\u00a0\u3000:：'\"“”‘’.,;·*_/\\()[\]{}<>-]+/g, '')
}

function stripDueHeaderSuffix(value: unknown): string {
  let current = String(value ?? '').normalize('NFKC').trim()
  const suffix =
    /\s*[（(]\s*(?:自动|auto|cw|year[\s-]*month|年\s*-\s*月)\s*[）)]\s*$/i
  while (suffix.test(current)) current = current.replace(suffix, '').trim()
  return current
}

function isDueDateHeader(value: unknown): boolean {
  const normalized = normalizeLabel(stripDueHeaderSuffix(value))
  return (
    DUE_DATE_HEADERS.has(normalized) ||
    normalized.includes('duedate') ||
    normalized.includes('duedata')
  )
}

function isLegacyAutoHeader(value: unknown): boolean {
  return LEGACY_AUTO_HEADERS.has(normalizeLabel(value))
}

function isDueFormatHeader(value: unknown): boolean {
  const raw = String(value ?? '').trim()
  return raw !== stripDueHeaderSuffix(raw) && isDueDateHeader(raw)
}

function normalizeValue(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\u2212/g, '-')
}

function parseCw(value: string): CwValue | null {
  const match = value.replace(/\s+/g, '').match(CW_PATTERN)
  if (!match) return null
  const firstWeek = Number(match[1])
  const lastWeek = Number(match[2] ?? match[1])
  const year = Number(match[3])
  if (
    !Number.isInteger(year) ||
    firstWeek < 1 ||
    firstWeek > 53 ||
    lastWeek < firstWeek ||
    lastWeek > 53
  ) {
    return null
  }
  return { kind: 'cw', year, firstWeek, lastWeek }
}

function parseMonth(value: string): MonthValue | null {
  const match = value.match(MONTH_PATTERN)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = match[3] ? Number(match[3]) : undefined
  if (
    !Number.isInteger(year) ||
    month < 1 ||
    month > 12 ||
    (day !== undefined &&
      (!Number.isInteger(day) ||
        day < 1 ||
        day > new Date(Date.UTC(year, month, 0)).getUTCDate()))
  ) {
    return null
  }
  return { kind: 'year_month', year, month, day }
}

function parseScheduleDate(value: unknown): ParsedDate | null {
  const normalized = normalizeValue(value)
  return parseCw(normalized) ?? parseMonth(normalized)
}

function isoWeekInfo(date: Date): { year: number; week: number } {
  const current = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  )
  const weekday = current.getUTCDay() || 7
  current.setUTCDate(current.getUTCDate() + 4 - weekday)
  const year = current.getUTCFullYear()
  const yearStart = new Date(Date.UTC(year, 0, 1))
  const week = Math.ceil(
    ((current.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  )
  return { year, week }
}

function mondayOfIsoWeek(year: number, week: number): Date {
  const january4 = new Date(Date.UTC(year, 0, 4))
  const january4Weekday = (january4.getUTCDay() + 6) % 7
  return new Date(
    Date.UTC(year, 0, 4 - january4Weekday + (week - 1) * 7),
  )
}

function formatMonth(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

function monthRangeFromCw(value: CwValue): string {
  const start = mondayOfIsoWeek(value.year, value.firstWeek)
  const end = mondayOfIsoWeek(value.year, value.lastWeek)
  // Thursday is the ISO week's representative date and keeps CW 01 in its
  // nominal planning year even when that week begins in December.
  start.setUTCDate(start.getUTCDate() + 3)
  end.setUTCDate(end.getUTCDate() + 3)
  const firstMonth = formatMonth(start)
  const lastMonth = formatMonth(end)
  return firstMonth === lastMonth ? firstMonth : `${firstMonth}～${lastMonth}`
}

function formatCw(year: number, week: number): string {
  return `CW/${String(week).padStart(2, '0')}/${year}`
}

function cwRangeFromMonth(value: MonthValue): string {
  const start =
    value.day !== undefined
      ? new Date(Date.UTC(value.year, value.month - 1, value.day))
      : new Date(Date.UTC(value.year, value.month - 1, 1))
  const end =
    value.day !== undefined
      ? start
      : new Date(Date.UTC(value.year, value.month, 0))
  const first = isoWeekInfo(start)
  const last = isoWeekInfo(end)
  if (value.day !== undefined || first.year !== last.year) {
    return first.year === last.year && first.week === last.week
      ? formatCw(first.year, first.week)
      : `${formatCw(first.year, first.week)}～${formatCw(last.year, last.week)}`
  }
  return first.week === last.week
    ? formatCw(first.year, first.week)
    : `CW/${String(first.week).padStart(2, '0')}-${String(last.week).padStart(2, '0')}/${first.year}`
}

function conversionDirection(values: string[]): ConversionDirection | null {
  let cwCount = 0
  let monthCount = 0
  for (const value of values) {
    const parsed = parseScheduleDate(value)
    if (parsed?.kind === 'cw') cwCount += 1
    if (parsed?.kind === 'year_month') monthCount += 1
  }
  if (!cwCount && !monthCount) return null
  return cwCount >= monthCount ? 'year_month' : 'cw'
}

function convertedValue(value: unknown): string {
  const parsed = parseScheduleDate(value)
  if (!parsed) return ''
  return parsed.kind === 'cw'
    ? monthRangeFromCw(parsed)
    : cwRangeFromMonth(parsed)
}

function sourceFormat(direction: ConversionDirection): ConversionDirection {
  return direction === 'year_month' ? 'cw' : 'year_month'
}

function dueDateBaseHeader(value: unknown, locale: ReportLocale): string {
  if (locale === 'en') return 'Due date'
  return stripDueHeaderSuffix(value) || 'Due date'
}

function dueDateFormatHeader(
  base: string,
  direction: ConversionDirection,
  locale: ReportLocale,
): string {
  if (locale === 'en') {
    return direction === 'cw' ? `${base} (CW)` : `${base} (Year-Month)`
  }
  return direction === 'cw' ? `${base}（CW）` : `${base}（年-月）`
}

function tableColumns(table: FlexibleTable): number {
  return Math.max(1, ...table.rows.map((row) => row.length))
}

function remapCellMap<T>(
  values: Record<string, T> | undefined,
  removedColumn: number,
  clone: (value: T) => T,
): Record<string, T> | undefined {
  if (!values) return undefined
  const next: Record<string, T> = {}
  for (const [key, value] of Object.entries(values)) {
    const [row, column] = key.split(':').map(Number)
    if (!Number.isInteger(row) || !Number.isInteger(column) || column === removedColumn) {
      continue
    }
    const mapped = column > removedColumn ? column - 1 : column
    next[`${row}:${mapped}`] = clone(value)
  }
  return Object.keys(next).length ? next : undefined
}

function remapSpansAfterColumnRemoval(
  spans: TableSpan[] | undefined,
  removedColumn: number,
): TableSpan[] | undefined {
  if (!spans?.length) return spans
  const next = spans.flatMap<TableSpan>((span) => {
    if (removedColumn < span.c) return [{ ...span, c: span.c - 1 }]
    if (removedColumn >= span.c + span.cs) return [{ ...span }]
    if (removedColumn === span.c) {
      const colSpan = span.cs - 1
      return colSpan > 0 ? [{ ...span, cs: colSpan }] : []
    }
    return [{ ...span, cs: span.cs - 1 }]
  })
  return next.length ? next : undefined
}

function removeColumn(table: FlexibleTable, column: number): FlexibleTable {
  const nextRows = table.rows.map((row) =>
    row.filter((_, index) => index !== column),
  )
  return {
    ...table,
    rows: nextRows,
    column_widths: table.column_widths?.filter((_, index) => index !== column),
    spans: remapSpansAfterColumnRemoval(table.spans, column),
    cell_styles: remapCellMap(table.cell_styles, column, (style) => ({ ...style })),
    cell_html: remapCellMap(table.cell_html, column, (value) => value),
    auto_schedule: undefined,
  }
}

function existingAutoColumn(table: FlexibleTable): number {
  const recorded = table.auto_schedule?.column
  const headerRows = new Set(table.header_rows ?? [0])
  const firstDueColumn = sourceDueColumn(table, headerRows)
  if (
    Number.isInteger(recorded) &&
    recorded !== undefined &&
    recorded >= 0 &&
    recorded > firstDueColumn &&
    Array.from(headerRows).some((row) =>
      isDueFormatHeader(table.rows[row]?.[recorded]),
    )
  ) {
    return recorded
  }
  for (const row of headerRows) {
    const cells = table.rows[row] ?? []
    const legacy = cells.findIndex((cell) => isLegacyAutoHeader(cell))
    if (legacy >= 0) return legacy
    const formatted = cells.flatMap((cell, column) =>
      isDueFormatHeader(cell) ? [column] : [],
    )
    if (formatted.length > 1) return formatted[formatted.length - 1]
  }
  return -1
}

function sourceDueColumn(table: FlexibleTable, headerRows: Set<number>): number {
  for (const row of headerRows) {
    const cells = table.rows[row] ?? []
    const column = cells.findIndex((cell) => isDueDateHeader(cell))
    if (column >= 0) return column
  }
  return -1
}

/**
 * Adds or refreshes one derived column after the original schedule table.
 * The source Due date column is never overwritten.
 */
export function withScheduleConversionColumn(
  table: FlexibleTable,
  variant: string,
  locale: ReportLocale,
): FlexibleTable {
  if (variant !== 'schedule') return table

  const existing = existingAutoColumn(table)
  const existingAutoWidth =
    existing >= 0
      ? Number(table.column_widths?.[existing]) || table.auto_schedule?.width
      : table.auto_schedule?.width
  const sourceTable = existing >= 0 ? removeColumn(table, existing) : table
  const headerRows = new Set(sourceTable.header_rows ?? [0])
  const dueColumn = sourceDueColumn(sourceTable, headerRows)
  if (dueColumn < 0) {
    return sourceTable === table ? table : sourceTable
  }

  const bodyValues = sourceTable.rows
    .filter((_, index) => !headerRows.has(index))
    .map((row) => normalizeValue(row[dueColumn]))
    .filter(Boolean)
  const direction = conversionDirection(bodyValues)
  if (!direction) {
    return sourceTable === table ? table : sourceTable
  }

  const columns = tableColumns(sourceTable)
  const autoColumn = columns
  const sourceDirection = sourceFormat(direction)
  const headerRow = Array.from(headerRows)[0]
  const baseHeader = dueDateBaseHeader(
    headerRow === undefined ? '' : sourceTable.rows[headerRow]?.[dueColumn],
    locale,
  )
  const sourceHeader = dueDateFormatHeader(baseHeader, sourceDirection, locale)
  const convertedHeader = dueDateFormatHeader(baseHeader, direction, locale)
  const rows = sourceTable.rows.map((row, rowIndex) => {
    const sourceRow = headerRows.has(rowIndex)
      ? row.map((value, column) =>
          column === dueColumn && isDueDateHeader(value) ? sourceHeader : value,
        )
      : row
    return [
      ...sourceRow,
      headerRows.has(rowIndex) ? convertedHeader : convertedValue(row[dueColumn]),
    ]
  })
  const sourceWidths = sourceTable.column_widths?.slice(0, columns)
  const widths = sourceWidths
    ? [
        ...sourceWidths,
        existingAutoWidth ??
          sourceWidths[dueColumn] ??
          sourceWidths[sourceWidths.length - 1] ??
          140,
      ]
    : undefined
  const styles: Record<string, CellStyle> = Object.fromEntries(
    Object.entries(sourceTable.cell_styles ?? {}).map(([key, style]) => [
      key,
      { ...style },
    ]),
  )
  sourceTable.rows.forEach((_, rowIndex) => {
    const sourceStyle = sourceTable.cell_styles?.[`${rowIndex}:${dueColumn}`]
    styles[`${rowIndex}:${autoColumn}`] = {
      ...(sourceStyle ?? {}),
      align: 'center',
    }
  })

  return {
    ...sourceTable,
    rows,
    ...(widths ? { column_widths: widths } : {}),
    cell_styles: styles,
    auto_schedule: {
      source_column: dueColumn,
      column: autoColumn,
      direction,
      ...(existingAutoWidth ? { width: existingAutoWidth } : {}),
    },
  }
}
