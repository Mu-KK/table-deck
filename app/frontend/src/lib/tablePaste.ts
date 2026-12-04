import type { TableSpan } from '../types'

export interface ParsedPasteTable {
  rows: string[][]
  markdown: boolean
  headerRows?: number[]
  spans?: TableSpan[]
}

function cleanRaw(value: unknown): string {
  return String(value ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b\uFEFF]/g, '')
}

export function cleanCell(value: unknown): string {
  return cleanRaw(value).trim()
}

function cleanText(value: unknown): string {
  return cleanRaw(String(value ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')).replace(
    /\s+$/,
    '',
  )
}

function hasContent(row: string[]): boolean {
  return row.some((cell) => cell.trim().length > 0)
}

function isMarkdownSeparator(row: string[]): boolean {
  const populated = row.filter(Boolean)
  return populated.length > 0 && populated.every((cell) => /^:?-{3,}:?$/.test(cell))
}

function pipeCount(line: string): number {
  return Array.from(line).filter((char) => char === '|').length
}

function splitMarkdownRow(line: string): string[] {
  let source = line.trim()
  if (source.startsWith('|')) source = source.slice(1)
  if (source.endsWith('|') && !source.endsWith('\\|')) source = source.slice(0, -1)
  const cells: string[] = []
  let current = ''
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '\\' && source[index + 1] === '|') {
      current += '|'
      index += 1
    } else if (source[index] === '|') {
      cells.push(cleanCell(current))
      current = ''
    } else {
      current += source[index]
    }
  }
  cells.push(cleanCell(current))
  return cells
}

function splitTabRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const finish = () => {
    row.push(cleanCell(cell))
    rows.push(row)
    row = []
    cell = ''
  }
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"'
        index += 1
      } else {
        quoted = !quoted
      }
    } else if (!quoted && char === '\t') {
      row.push(cleanCell(cell))
      cell = ''
    } else if (!quoted && char === '\n') {
      finish()
    } else {
      cell += char
    }
  }
  if (cell || row.length) finish()
  return rows
}

function splitGroups(rows: string[][]): string[][][] {
  const groups: string[][][] = []
  let current: string[][] = []
  for (const row of rows) {
    if (!hasContent(row)) {
      if (current.length) groups.push(current)
      current = []
    } else {
      current.push(row)
    }
  }
  if (current.length) groups.push(current)
  return groups
}

function inferHeader(rows: string[][], explicit = false): number[] {
  const first = rows[0]
  if (!first) return []
  if (explicit) return [0]
  const hint =
    /^(item|org|qty|quantity|vendor|supplier|criteria|remark|total|项目|厂商|供应商|数量|评分|备注|合计)/i
  return first.some((cell) => hint.test(cell.trim())) ? [0] : []
}

function parseTextTables(text: string): ParsedPasteTable[] {
  const normalized = cleanText(text)
  const lines = normalized.split('\n')
  const markdown = lines.some((line) => pipeCount(line) >= 2)
  if (markdown) {
    const groups: string[][] = []
    let current: string[] = []
    for (const line of lines) {
      if (!line.trim()) {
        if (current.length) groups.push(current)
        current = []
      } else {
        current.push(line)
      }
    }
    if (current.length) groups.push(current)
    return groups.map((lines) => {
      const parsed = lines.map(splitMarkdownRow)
      const separator = parsed.findIndex(isMarkdownSeparator)
      const rows = parsed.filter((row) => !isMarkdownSeparator(row))
      return {
        rows,
        markdown: true,
        headerRows: inferHeader(rows, separator === 1),
      }
    })
  }
  return splitGroups(splitTabRows(normalized)).map((rows) => ({
    rows,
    markdown: false,
    headerRows: inferHeader(rows),
  }))
}

function spanSize(value: string | null): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(1, Math.trunc(parsed)) : 1
}

function parseHtmlTables(html: string): ParsedPasteTable[] {
  if (!html.trim() || typeof DOMParser === 'undefined') return []
  const document = new DOMParser().parseFromString(html, 'text/html')
  return Array.from(document.querySelectorAll('table')).flatMap((table) => {
    const sourceRows = Array.from(table.querySelectorAll('tr'))
    const rows: string[][] = []
    const spans: TableSpan[] = []
    const covered = new Set<string>()

    sourceRows.forEach((sourceRow, rowIndex) => {
      let column = 0
      rows[rowIndex] = []
      for (const sourceCell of Array.from(sourceRow.querySelectorAll('th, td'))) {
        while (covered.has(`${rowIndex}:${column}`)) column += 1
        const rs = spanSize(sourceCell.getAttribute('rowspan'))
        const cs = spanSize(sourceCell.getAttribute('colspan'))
        rows[rowIndex][column] = cleanCell(
          (sourceCell.innerHTML || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''),
        )
        if (rs > 1 || cs > 1) {
          spans.push({ r: rowIndex, c: column, rs, cs })
          for (let dr = 0; dr < rs; dr += 1) {
            for (let dc = 0; dc < cs; dc += 1) {
              if (dr || dc) covered.add(`${rowIndex + dr}:${column + dc}`)
            }
          }
        }
        column += cs
      }
    })

    const width = Math.max(1, ...rows.map((row) => row.length))
    const dense = rows.map((row) =>
      Array.from({ length: width }, (_, column) => String(row[column] ?? '')),
    )
    return splitGroups(dense).map((group, index) => ({
      rows: group,
      markdown: false,
      headerRows:
        index === 0 && sourceRows[0]?.querySelector('th') ? [0] : inferHeader(group),
      ...(spans.length ? { spans } : {}),
    }))
  })
}

export function clipboardPasteTables(data: DataTransfer | null): ParsedPasteTable[] {
  if (!data) return []
  const plain = cleanText(data.getData('text/plain') || '')
  const htmlTables = parseHtmlTables(data.getData('text/html') || '').filter(
    (table) => table.rows.length && Math.max(...table.rows.map((row) => row.length)) >= 2,
  )
  if (htmlTables.some((table) => table.spans?.length)) return htmlTables
  if (plain.includes('\t') || plain.split('\n').some((line) => pipeCount(line) >= 2)) {
    return parseTextTables(plain).filter(
      (table) => table.rows.length && Math.max(...table.rows.map((row) => row.length)) >= 2,
    )
  }
  return htmlTables
}

