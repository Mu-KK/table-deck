import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bold,
  GripVertical,
  Italic,
  Layers3,
  List,
  Maximize2,
  Minimize2,
  PaintBucket,
  Pencil,
  Redo2,
  Table2,
  Undo2,
  X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PointerEvent as ReactPointerEvent } from 'react'

import {
  hasRichFormattingHtml,
  plainTextToHtml,
  richHtmlForCell,
  sanitizeRichHtml,
  setRichHtml,
} from '../lib/richText'
import {
  agendaProjectNumbers,
  defaultAgendaItems,
  effectiveReportHeaderLabel,
  effectiveSummaryNote,
  isSummaryPage,
  reportCopy,
  reportLocale,
  type ReportLocale,
} from '../lib/localization'
import { withScheduleConversionColumn } from '../lib/scheduleColumns'
import { PageTypeIcon } from '../components/PageTypeIcon'
import { ReportColorPalette } from '../components/ReportColorPalette'
import type {
  Asset,
  CellHorizontalAlign,
  CellStyle,
  FlexibleTable,
  ImageAlign,
  ImageLayout,
  Meeting,
  Page,
  PagePayload,
  Project,
  TableSpan,
} from '../types'
import {
  CONTENT_HEIGHT,
  CONTENT_WIDTH,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  effectiveTableCellFont,
  effectiveReportCellStyle,
  layoutReportPage,
  tableVariantForPage,
  type ReportBlockPlacement,
  type ReportBlockSpec,
  type ReportFlowPage,
  type TableVariant,
} from './measure'

interface Props {
  meeting: Meeting
  pagesByProject: Record<number, Page[]>
  onPageChange: (
    pageId: number,
    patch: { title?: string; payload?: PagePayload },
  ) => Promise<Page>
  onReorderPages: (projectId: number, pageIds: number[]) => Promise<Page[]>
  onExit: () => void
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

interface PageSnapshot {
  pageId: number
  title: string
  payload: PagePayload
}

interface PageEditAction {
  kind: 'page'
  before: PageSnapshot
  after: PageSnapshot
  label: string
}

interface PageOrderEditAction {
  kind: 'order'
  projectId: number
  before: number[]
  after: number[]
  label: string
}

type ReportEditAction = PageEditAction | PageOrderEditAction

interface CoverSlide {
  id: string
  kind: 'cover'
}

interface AgendaSlide {
  id: string
  kind: 'agenda'
}

interface DividerSlide {
  id: string
  kind: 'divider'
  title: string
  project?: Project
  pageId?: number
}

interface ContentSlide {
  id: string
  kind: 'content'
  project: Project
  page: Page
  flow: ReportFlowPage
}

type ReportSlide = CoverSlide | AgendaSlide | DividerSlide | ContentSlide

interface TableGridPoint {
  row: number
  column: number
}

interface TableGridSelection {
  anchor: TableGridPoint
  focus: TableGridPoint
}

interface TableSelectionBounds {
  top: number
  bottom: number
  left: number
  right: number
}

function assetUrl(asset: Asset) {
  return asset.url ?? `/api/assets/${asset.id}`
}

function reportContentOrder(page: Page): string[] {
  const tables = page.payload.tables ?? []
  const texts = page.payload.texts ?? []
  const assets = page.assets ?? []
  const valid = [
    ...tables.map((table) => `table:${table.id}`),
    ...texts.map((text) => `text:${text.id}`),
    ...assets.map((asset) => `asset:${asset.id}`),
  ]
  const saved = (page.payload.content_order ?? []).filter((key) =>
    valid.includes(key),
  )
  return [
    ...saved,
    ...valid.filter((key) => !saved.includes(key)),
  ]
}

function orderedBlocks(page: Page, locale: ReportLocale): ReportBlockSpec[] {
  const variant = tableVariantForPage(page)
  const tables = page.payload.tables ?? []
  const texts = page.payload.texts ?? []
  const assets = page.assets ?? []
  const order = reportContentOrder(page)
  return order.flatMap<ReportBlockSpec>((key) => {
    const [kind, id] = key.split(':', 2)
    if (kind === 'table') {
      const table = tables.find((item) => item.id === id)
      const displayTable = table
        ? withScheduleConversionColumn(table, variant, locale)
        : undefined
      return table
        ? [
            {
              key,
              sourceKey: key,
              kind: 'table' as const,
              table: displayTable,
              variant,
              sourcePageId: page.id,
              sourceTableId: table.id,
              sourceRows: table.rows.map((_, index) => index),
            },
          ]
        : []
    }
    if (kind === 'text') {
      const text = texts.find((item) => item.id === id)
      return text
        ? [{ key, sourceKey: key, kind: 'text' as const, text: text.text }]
        : []
    }
    if (kind === 'asset') {
      const asset = assets.find((item) => item.id === Number(id))
      if (!asset) return []
      const layout = page.payload.image_layouts?.[id]
      return [
        {
          key,
          sourceKey: key,
          kind: 'asset' as const,
          asset,
          imageWidth: layout?.width ?? 100,
          imageAlign: layout?.align ?? 'center',
        },
      ]
    }
    return []
  })
}

function buildSlides(meeting: Meeting, pagesByProject: Record<number, Page[]>): ReportSlide[] {
  const locale = reportLocale(meeting.country)
  const slides: ReportSlide[] = [
    { id: 'cover', kind: 'cover' },
    { id: 'agenda', kind: 'agenda' },
  ]
  for (const project of meeting.projects) {
    const allPages = pagesByProject[project.id] ?? []
    const pages = allPages.filter((page) => page.visible)
    if (!pages.length) continue
    slides.push({
      id: `divider-${project.id}`,
      kind: 'divider',
      title: project.name,
      project,
    })
    for (const page of pages) {
      if (page.page_type === 'divider') {
        slides.push({
          id: `divider-page-${page.id}`,
          kind: 'divider',
          title: page.title,
          project,
          pageId: page.id,
        })
        continue
      }
      const specs = orderedBlocks(page, locale)
      const tail = isSummaryPage(page)
        ? {
            key: 'summary-fixed-note',
            kind: 'text' as const,
            text: effectiveSummaryNote(page, locale),
          }
        : undefined
      if (!specs.length && !tail) continue
      const flowPages = layoutReportPage(
        specs,
        tableVariantForPage(page),
        CONTENT_WIDTH,
        CONTENT_HEIGHT,
        { tail },
      )
      for (const [index, flow] of flowPages.entries()) {
        slides.push({
          id: `page-${page.id}-${index}`,
          kind: 'content',
          project,
          page,
          flow: { ...flow, continued: index > 0 || flow.continued },
        })
      }
    }
  }
  return slides
}

const REPORT_MIN_COLUMN_WIDTH = 56

function reportColumnWidths(table: FlexibleTable, columns: number): number[] | null {
  if (!table.column_widths?.length) return null
  const fallback = Number(table.column_widths[table.column_widths.length - 1])
  return Array.from({ length: columns }, (_, index) => {
    const value = Number(table.column_widths?.[index])
    return Math.max(1, Number.isFinite(value) ? value : fallback || 140)
  })
}

function columnBoundariesFromWidths(widths: number[]): number[] {
  const total = widths.reduce((sum, value) => sum + Math.max(1, value), 0)
  const boundaries = [0]
  let used = 0
  for (const width of widths) {
    used += Math.max(1, width)
    boundaries.push((used / Math.max(1, total)) * 100)
  }
  boundaries[boundaries.length - 1] = 100
  return boundaries
}

function widthsFromColumnBoundaries(boundaries: number[]): number[] {
  return boundaries
    .slice(1)
    .map((value, index) =>
      Math.max(1, ((value - boundaries[index]) / 100) * 1000),
    )
}

function measuredColumnBoundaries(
  tableElement: HTMLTableElement,
  wrapperElement: HTMLElement,
  columns: number,
): number[] {
  const tableRect = tableElement.getBoundingClientRect()
  const wrapperRect = wrapperElement.getBoundingClientRect()
  if (tableRect.width < 1) {
    return Array.from({ length: columns + 1 }, (_, index) => (index / columns) * 100)
  }
  const scale = tableElement.offsetWidth
    ? Math.max(0.01, tableRect.width / tableElement.offsetWidth)
    : 1
  const wrapperWidth = Math.max(1, wrapperRect.width / scale)

  const samples = Array.from({ length: columns + 1 }, () => [] as number[])
  for (const row of Array.from(tableElement.rows)) {
    let column = 0
    for (const cell of Array.from(row.cells)) {
      const rect = cell.getBoundingClientRect()
      if (rect.width > 0) {
        samples[Math.min(column, columns)].push(rect.left - wrapperRect.left)
      }
      column += Math.max(1, cell.colSpan)
      if (column > columns) break
      samples[column].push(rect.right - wrapperRect.left)
    }
  }

  const resolved = samples.map((values) =>
    values.length
      ? values
          .map((value) => value / scale)
          .sort((left, right) => left - right)[Math.floor(values.length / 2)]
      : Number.NaN,
  )
  resolved[0] = 0
  resolved[columns] = tableRect.width / scale
  for (let index = 1; index < columns; index += 1) {
    if (Number.isFinite(resolved[index])) continue
    let left = index - 1
    let right = index + 1
    while (left > 0 && !Number.isFinite(resolved[left])) left -= 1
    while (right < columns && !Number.isFinite(resolved[right])) right += 1
    const leftValue = resolved[left]
    const rightValue = resolved[right]
    resolved[index] =
      leftValue + ((rightValue - leftValue) * (index - left)) / (right - left)
  }

  let previous = 0
  return resolved.map((value, index) => {
    if (index === 0) return 0
    const next = Math.max(previous, Math.min(tableRect.width / scale, value))
    previous = next
    return (next / wrapperWidth) * 100
  })
}

function tableSelectionBounds(selection: TableGridSelection): TableSelectionBounds {
  return {
    top: Math.min(selection.anchor.row, selection.focus.row),
    bottom: Math.max(selection.anchor.row, selection.focus.row),
    left: Math.min(selection.anchor.column, selection.focus.column),
    right: Math.max(selection.anchor.column, selection.focus.column),
  }
}

function tableCellKey(row: number, column: number) {
  return `${row}:${column}`
}

function editablePlainText(editor: HTMLElement): string {
  const clone = editor.cloneNode(true) as HTMLElement
  clone.querySelectorAll('br').forEach((element) => {
    element.replaceWith(document.createTextNode('\n'))
  })
  clone.querySelectorAll('div, p').forEach((element) => {
    element.append(document.createTextNode('\n'))
  })
  return (clone.textContent ?? '').replace(/\r\n?/g, '\n')
}

function insertLineBreak() {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return
  const range = selection.getRangeAt(0)
  range.deleteContents()
  const br = document.createElement('br')
  range.insertNode(br)
  range.setStartAfter(br)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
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

function applySelectionStyle(property: 'color' | 'font-size', value: string) {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return false
  const range = selection.getRangeAt(0)
  if (range.collapsed) return false
  const span = document.createElement('span')
  span.style.setProperty(property, value)
  try {
    range.surroundContents(span)
  } catch {
    const fragment = range.extractContents()
    span.appendChild(fragment)
    range.insertNode(span)
  }
  selection.removeAllRanges()
  const next = document.createRange()
  next.selectNodeContents(span)
  selection.addRange(next)
  return true
}

function snapshotPage(page: Page): PageSnapshot {
  return {
    pageId: page.id,
    title: page.title,
    payload: page.payload,
  }
}

function EditToggle({
  active,
  floating = false,
  onToggle,
}: {
  active: boolean
  floating?: boolean
  onToggle: () => void
}) {
  return (
    <div className={`report-edit-toggle ${floating ? 'is-floating' : ''}`}>
      <button
        type="button"
        className={active ? 'active' : ''}
        aria-pressed={active}
        title={active ? '退出汇报编辑' : '编辑汇报页面'}
        onClick={onToggle}
      >
        <Pencil size={14} />
        编辑
      </button>
    </div>
  )
}

export function ReportView({
  meeting,
  pagesByProject,
  onPageChange,
  onReorderPages,
  onExit,
}: Props) {
  const [slides, setSlides] = useState<ReportSlide[]>([])
  const [activeIndex, setActiveIndex] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [fullscreen, setFullscreen] = useState(false)
  const [layoutMs, setLayoutMs] = useState(0)
  const [editMode, setEditMode] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [editError, setEditError] = useState('')
  const [editHint, setEditHint] = useState('')
  const [draggedReportPageId, setDraggedReportPageId] = useState<number | null>(null)
  const [pageDropHint, setPageDropHint] = useState<{
    id: number
    after: boolean
  } | null>(null)
  const [undoStack, setUndoStack] = useState<ReportEditAction[]>([])
  const [redoStack, setRedoStack] = useState<ReportEditAction[]>([])
  const shellRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const activeSlideRef = useRef<ReportSlide | null>(null)
  const resizingColumnRef = useRef(false)
  const savingRef = useRef(false)
  const inlineRangeRef = useRef<Range | null>(null)
  activeSlideRef.current = slides[activeIndex] ?? null

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      await document.fonts?.ready
      if (cancelled) return
      const started = performance.now()
      const next = buildSlides(meeting, pagesByProject)
      const previous = activeSlideRef.current
      let nextIndex = 0
      if (previous) {
        const exact = next.findIndex((slide) => slide.id === previous.id)
        if (exact >= 0) {
          nextIndex = exact
        } else if (previous.kind === 'content') {
          const samePage = next.findIndex(
            (slide) =>
              slide.kind === 'content' && slide.page.id === previous.page.id,
          )
          if (samePage >= 0) nextIndex = samePage
        }
      }
      setSlides(next)
      setActiveIndex(nextIndex)
      setLayoutMs(Math.round(performance.now() - started))
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [meeting, pagesByProject])

  useEffect(() => {
    const onFullscreen = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFullscreen)
    return () => document.removeEventListener('fullscreenchange', onFullscreen)
  }, [])

  useEffect(() => {
    const onSelectionChange = () => {
      const selection = window.getSelection()
      if (!selection?.rangeCount) return
      const range = selection.getRangeAt(0)
      const container =
        range.commonAncestorContainer instanceof Element
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement
      if (!container?.closest('[data-report-rich-editor="true"]')) return
      inlineRangeRef.current = range.cloneRange()
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const resize = () => {
      const rect = stage.getBoundingClientRect()
      const next = Math.min(
        Math.max(0.1, (rect.width - 28) / SLIDE_WIDTH),
        Math.max(0.1, (rect.height - 28) / SLIDE_HEIGHT),
      )
      setZoom(next)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [fullscreen])

  const go = (delta: number) => {
    setActiveIndex((index) => Math.max(0, Math.min(slides.length - 1, index + delta)))
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (resizingColumnRef.current) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        target.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return
      }
      if (editMode && event.key !== 'Escape') return
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === 'ArrowDown') {
        event.preventDefault()
        go(1)
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp' || event.key === 'ArrowUp') {
        event.preventDefault()
        go(-1)
      } else if (event.key === 'Home') {
        event.preventDefault()
        setActiveIndex(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        setActiveIndex(Math.max(0, slides.length - 1))
      } else if (event.key === 'Escape') {
        if (editMode) {
          event.preventDefault()
          setEditMode(false)
        } else if (document.fullscreenElement) {
          event.preventDefault()
          void document.exitFullscreen().catch(() => setFullscreen(false))
        } else if (fullscreen) {
          setFullscreen(false)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editMode, fullscreen, slides.length])

  const toggleFullscreen = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => setFullscreen(false))
    } else {
      await shellRef.current?.requestFullscreen()
    }
  }

  useEffect(() => {
    if (saveState !== 'saved') return
    const timeout = window.setTimeout(() => setSaveState('idle'), 1800)
    return () => window.clearTimeout(timeout)
  }, [saveState])

  const findPage = (pageId: number) =>
    Object.values(pagesByProject)
      .flat()
      .find((page) => page.id === pageId)

  const persistPage = async (
    pageId: number,
    patch: { title?: string; payload?: PagePayload },
  ) => {
    if (savingRef.current) throw new Error('上一项修改仍在保存，请稍候')
    savingRef.current = true
    setSaveState('saving')
    setEditError('')
    try {
      const saved = await onPageChange(pageId, patch)
      setSaveState('saved')
      return saved
    } catch (cause) {
      setSaveState('error')
      setEditError(cause instanceof Error ? cause.message : '汇报修改保存失败，请重试')
      throw cause
    } finally {
      savingRef.current = false
    }
  }

  const applyPageEdit = async (
    pageId: number,
    patch: { title?: string; payload?: PagePayload },
    label: string,
  ) => {
    const page = findPage(pageId)
    if (!page) throw new Error('汇报页面已失效，请重新进入汇报模式')
    const before = snapshotPage(page)
    const saved = await persistPage(pageId, patch)
    setUndoStack((current) => [
      ...current.slice(-49),
      { kind: 'page', before, after: snapshotPage(saved), label },
    ])
    setRedoStack([])
    setEditHint(label)
    return saved
  }

  const restoreSnapshot = async (
    action: PageEditAction,
    snapshot: PageSnapshot,
    label: string,
  ) => {
    await persistPage(action.before.pageId, {
      title: snapshot.title,
      payload: snapshot.payload,
    })
    setEditHint(label)
  }

  const persistPageOrder = async (projectId: number, pageIds: number[]) => {
    if (savingRef.current) throw new Error('上一项修改仍在保存，请稍候')
    savingRef.current = true
    setSaveState('saving')
    setEditError('')
    try {
      const saved = await onReorderPages(projectId, pageIds)
      setSaveState('saved')
      return saved
    } catch (cause) {
      setSaveState('error')
      setEditError(cause instanceof Error ? cause.message : '页面顺序保存失败，请重试')
      throw cause
    } finally {
      savingRef.current = false
    }
  }

  const applyPageOrder = async (
    projectId: number,
    before: number[],
    after: number[],
  ) => {
    await persistPageOrder(projectId, after)
    setUndoStack((current) => [
      ...current.slice(-49),
      { kind: 'order', projectId, before, after, label: '调整页面顺序' },
    ])
    setRedoStack([])
    setEditHint('调整页面顺序')
  }

  const undo = async () => {
    const action = undoStack.at(-1)
    if (!action) return
    try {
      if (action.kind === 'order') {
        await persistPageOrder(action.projectId, action.before)
      } else {
        await restoreSnapshot(action, action.before, `已撤销：${action.label}`)
      }
      setUndoStack((current) => current.slice(0, -1))
      setRedoStack((current) => [...current.slice(-49), action])
    } catch {
      // The save error is surfaced by persistPage.
    }
  }

  const redo = async () => {
    const action = redoStack.at(-1)
    if (!action) return
    try {
      if (action.kind === 'order') {
        await persistPageOrder(action.projectId, action.after)
      } else {
        await restoreSnapshot(action, action.after, `已重做：${action.label}`)
      }
      setRedoStack((current) => current.slice(0, -1))
      setUndoStack((current) => [...current.slice(-49), action])
    } catch {
      // The save error is surfaced by persistPage.
    }
  }

  const updateTablePayload = (
    page: Page,
    tableId: string,
    update: (table: FlexibleTable) => FlexibleTable,
  ) => {
    const tables = page.payload.tables ?? []
    if (!tables.some((table) => table.id === tableId)) {
      throw new Error('未找到对应表格，请刷新后重试')
    }
    return {
      ...page.payload,
      tables: tables.map((table) => (table.id === tableId ? update(table) : table)),
    }
  }

  const commitColumnWidths = async (
    pageId: number,
    tableId: string,
    columnWidths: number[],
  ) => {
    const page = findPage(pageId)
    if (!page) throw new Error('汇报页面已失效，请重新进入汇报模式')
    const payload = updateTablePayload(page, tableId, (table) => {
      const displayTable = withScheduleConversionColumn(
        table,
        tableVariantForPage(page),
        reportLocale(meeting.country),
      )
      const autoColumn = displayTable.auto_schedule?.column
      const autoSchedule = displayTable.auto_schedule ?? table.auto_schedule
      const autoWidth =
        autoColumn === undefined ? undefined : columnWidths[autoColumn]
      const sourceWidths =
        autoColumn === undefined
          ? columnWidths
          : columnWidths.filter((_, index) => index !== autoColumn)
      return {
        ...table,
        column_widths: sourceWidths,
        ...(autoSchedule
          ? {
              auto_schedule: {
                ...autoSchedule,
                ...(Number.isFinite(autoWidth) ? { width: autoWidth } : {}),
              },
            }
          : {}),
      }
    })
    await applyPageEdit(pageId, { payload }, '调整列宽')
  }

  const commitCellStyles = async (
    pageId: number,
    tableId: string,
    sourceRows: number[],
    left: number,
    right: number,
    patch: Partial<CellStyle>,
  ) => {
    const page = findPage(pageId)
    if (!page) throw new Error('汇报页面已失效，请重新进入汇报模式')
    const payload = updateTablePayload(page, tableId, (table) => {
      const cellStyles = { ...(table.cell_styles ?? {}) }
      for (const row of sourceRows) {
        for (let column = left; column <= right; column += 1) {
          const key = tableCellKey(row, column)
          const merged = { ...(cellStyles[key] ?? {}), ...patch }
          const cleaned = Object.fromEntries(
            Object.entries(merged).filter(
              ([, value]) => value !== undefined && value !== '',
            ),
          ) as CellStyle
          if (Object.keys(cleaned).length) cellStyles[key] = cleaned
          else delete cellStyles[key]
        }
      }
      return {
        ...table,
        cell_styles: Object.keys(cellStyles).length ? cellStyles : undefined,
      }
    })
    await applyPageEdit(pageId, { payload }, '设置单元格格式')
  }

  const toggleHeaderRow = async (
    pageId: number,
    tableId: string,
    sourceRow: number,
  ) => {
    const page = findPage(pageId)
    if (!page) throw new Error('汇报页面已失效，请重新进入汇报模式')
    let becameHeader = false
    const payload = updateTablePayload(page, tableId, (table) => {
      const headers = new Set(table.header_rows ?? [0])
      if (headers.has(sourceRow)) headers.delete(sourceRow)
      else {
        headers.add(sourceRow)
        becameHeader = true
      }
      return {
        ...table,
        header_rows: Array.from(headers).sort((left, right) => left - right),
      }
    })
    await applyPageEdit(
      pageId,
      { payload },
      becameHeader ? '设为表头' : '取消表头',
    )
  }

  const commitRowHeight = async (
    pageId: number,
    tableId: string,
    sourceRow: number,
    height: number,
  ) => {
    const page = findPage(pageId)
    if (!page) throw new Error('汇报页面已失效，请重新进入汇报模式')
    const payload = updateTablePayload(page, tableId, (table) => {
      const rowHeights = [...(table.row_heights ?? [])]
      while (rowHeights.length < table.rows.length) rowHeights.push(0)
      rowHeights[sourceRow] = Math.round(height * 10) / 10
      return { ...table, row_heights: rowHeights }
    })
    await applyPageEdit(pageId, { payload }, '调整行高')
  }

  const commitCellText = async (
    pageId: number,
    tableId: string,
    sourceRow: number,
    column: number,
    text: string,
    html: string,
  ) => {
    const page = findPage(pageId)
    if (!page) throw new Error('汇报页面已失效，请重新进入汇报模式')
    const payload = updateTablePayload(page, tableId, (table) => {
      if (!table.rows[sourceRow]) throw new Error('源表格行已失效，请刷新后重试')
      const rows = table.rows.map((row, rowIndex) =>
        rowIndex === sourceRow
          ? Array.from(
              { length: Math.max(row.length, column + 1) },
              (_, index) => row[index] ?? '',
            ).map((value, index) => (index === column ? text : value))
          : row,
      )
      const cellHtml = { ...(table.cell_html ?? {}) }
      const key = `${sourceRow}:${column}`
      const normalizedHtml =
        html && hasRichFormattingHtml(html) ? sanitizeRichHtml(html) : ''
      if (normalizedHtml) cellHtml[key] = normalizedHtml
      else delete cellHtml[key]
      return {
        ...table,
        rows,
        cell_html: Object.keys(cellHtml).length ? cellHtml : undefined,
      }
    })
    await applyPageEdit(pageId, { payload }, '修改表格文字')
  }

  const commitTextBlock = async (page: Page, textId: string, text: string) => {
    await applyPageEdit(
      page.id,
      {
        payload: {
          ...page.payload,
          texts: (page.payload.texts ?? []).map((item) =>
            item.id === textId ? { ...item, text } : item,
          ),
        },
      },
      '修改文字块',
    )
  }

  const commitHeaderLabel = async (page: Page, value: string) => {
    await applyPageEdit(
      page.id,
      {
        payload: {
          ...page.payload,
          report_header_label: value,
        },
      },
      '修改页标题',
    )
  }

  const commitPageTitle = async (page: Page, value: string) => {
    const title = value.trim() || page.title
    await applyPageEdit(page.id, { title }, '修改页面标签')
  }

  const commitSummaryNote = async (page: Page, value: string) => {
    const locale = reportLocale(meeting.country)
    const next = value.trim() ? value : effectiveSummaryNote(page, locale)
    await applyPageEdit(
      page.id,
      {
        payload: {
          ...page.payload,
          summary_note: next,
        },
      },
      '修改 Summary Note',
    )
  }

  const commitImageLayout = async (
    page: Page,
    assetId: number,
    layout: ImageLayout,
  ) => {
    await applyPageEdit(
      page.id,
      {
        payload: {
          ...page.payload,
          image_layouts: {
            ...(page.payload.image_layouts ?? {}),
            [String(assetId)]: {
              width: Math.max(25, Math.min(100, layout.width)),
              align: layout.align,
            },
          },
        },
      },
      '调整图片布局',
    )
  }

  const moveContentBlock = async (
    page: Page,
    sourceKey: string,
    direction: -1 | 1,
  ) => {
    const order = reportContentOrder(page)
    const index = order.indexOf(sourceKey)
    const target = index + direction
    if (index < 0 || target < 0 || target >= order.length) return
    const next = [...order]
    ;[next[index], next[target]] = [next[target], next[index]]
    await applyPageEdit(
      page.id,
      { payload: { ...page.payload, content_order: next } },
      '调整内容顺序',
    )
  }

  const toggleEditMode = () => {
    setEditError('')
    if (!savingRef.current) setSaveState('idle')
    inlineRangeRef.current = null
    setEditMode((current) => !current)
  }

  const restoreInlineRange = () => {
    const range = inlineRangeRef.current
    const active = document.activeElement
    const editor =
      active instanceof HTMLElement
        ? active.closest<HTMLElement>('[data-report-rich-editor="true"]')
        : null
    if (!editor || !range || !editor.contains(range.commonAncestorContainer)) {
      setEditError('请先点击表格文字并选中要设置格式的内容')
      return false
    }
    editor.focus({ preventScroll: true })
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    return true
  }

  const notifyInlineChange = () => {
    const editor = document.activeElement
    if (!(editor instanceof HTMLElement)) return
    editor.dispatchEvent(new InputEvent('input', { bubbles: true }))
    const selection = window.getSelection()
    if (selection?.rangeCount) {
      inlineRangeRef.current = selection.getRangeAt(0).cloneRange()
    }
  }

  const applyInlineCommand = (command: 'bold' | 'italic') => {
    if (!restoreInlineRange()) return
    document.execCommand('styleWithCSS', false, 'true')
    document.execCommand(command)
    notifyInlineChange()
  }

  const applyInlineColor = (value: string) => {
    if (!restoreInlineRange()) return
    if (!applySelectionStyle('color', value)) {
      setEditError('请先选中要改颜色的文字')
      return
    }
    notifyInlineChange()
  }

  const applyInlineFontSize = (value: number) => {
    if (!restoreInlineRange()) return
    if (!applySelectionStyle('font-size', `${value}px`)) {
      setEditError('请先选中要改字号的文字')
      return
    }
    notifyInlineChange()
  }

  const current = slides[activeIndex]
  const copy = reportCopy(
    meeting.country,
    meeting.projects.length,
    slides.length,
  )
  const activeProjectId =
    current?.kind === 'content' || current?.kind === 'divider'
      ? current.project?.id
      : undefined
  const navigationProjectId =
    activeProjectId ??
    meeting.projects[0]?.id
  const jumpProject = (projectId: number) => {
    const index = slides.findIndex(
      (slide) =>
        (slide.kind === 'content' && slide.project.id === projectId) ||
        (slide.kind === 'divider' && slide.project?.id === projectId),
    )
    if (index >= 0) setActiveIndex(index)
  }

  const activeSlideNav = useMemo(() => {
    if (!navigationProjectId) return []
    const seen = new Set<string>()
    const pageById = new Map(
      Object.values(pagesByProject)
        .flat()
        .map((page) => [page.id, page]),
    )
    const items = slides.flatMap((slide, index) => {
      if (slide.kind === 'content' && slide.project.id === navigationProjectId) {
        const key = `page-${slide.page.id}`
        if (seen.has(key)) return []
        seen.add(key)
        return [
          {
            key,
            index,
            label: slide.page.title,
            pageId: slide.page.id,
            statusLabel:
              slide.page.payload.manual_continuation === true
                ? '续页'
                : slide.page.page_type === 'divider'
                  ? '分隔'
                  : isSummaryPage(slide.page)
                    ? 'Summary'
                    : '',
          },
        ]
      }
      return []
    })
    return items.map((item, index) => ({
      ...item,
      orderLabel: String(index + 1).padStart(2, '0'),
      page: item.pageId ? pageById.get(item.pageId) : undefined,
    }))
  }, [navigationProjectId, pagesByProject, slides])

  const moveReportPage = async (
    draggedPageId: number,
    targetPageId: number,
    after: boolean,
  ) => {
    if (!navigationProjectId || draggedPageId === targetPageId) return
    const pageIds = activeSlideNav
      .map((item) => item.pageId)
      .filter((id): id is number => typeof id === 'number')
    if (!pageIds.includes(draggedPageId) || !pageIds.includes(targetPageId)) return
    const next = pageIds.filter((id) => id !== draggedPageId)
    const targetIndex = next.indexOf(targetPageId)
    if (targetIndex < 0) return
    next.splice(targetIndex + (after ? 1 : 0), 0, draggedPageId)
    if (next.every((id, index) => id === pageIds[index])) return
    try {
      await applyPageOrder(navigationProjectId, pageIds, next)
    } finally {
      setDraggedReportPageId(null)
      setPageDropHint(null)
    }
  }

  return (
    <div
      ref={shellRef}
      className={`report-shell ${fullscreen ? 'is-fullscreen' : ''} ${
        editMode ? 'is-editing' : ''
      }`}
      onWheel={(event) => {
        if (
          resizingColumnRef.current ||
          editMode ||
          !fullscreen ||
          Math.abs(event.deltaY) < 10
        ) {
          return
        }
        go(event.deltaY > 0 ? 1 : -1)
      }}
    >
      <header className="report-toolbar">
        <div className="report-brand">
          <span className="report-brand-mark">S</span>
          <div>
            <strong>{meeting.name}</strong>
            <small>
              {meeting.meeting_date ?? copy.noDate} · {copy.pageUnit}
            </small>
          </div>
        </div>
        <div className="report-actions">
          <span className="report-layout-time">{layoutMs} ms layout</span>
          {(editMode || saveState !== 'idle') && (
            <span className={`report-edit-status ${saveState}`}>
              {saveState === 'saving'
                ? '正在保存'
                : saveState === 'saved'
                  ? '修改已保存'
                  : saveState === 'error'
                    ? '保存失败'
                    : editHint || '编辑中'}
            </span>
          )}
          <button
            type="button"
            title="撤销上一项汇报修改"
            disabled={!undoStack.length || saveState === 'saving'}
            onClick={() => void undo()}
          >
            <Undo2 size={14} /> 撤销
          </button>
          <button
            type="button"
            title="重做下一项汇报修改"
            disabled={!redoStack.length || saveState === 'saving'}
            onClick={() => void redo()}
          >
            <Redo2 size={14} /> 重做
          </button>
          <EditToggle active={editMode} onToggle={toggleEditMode} />
          <button type="button" onClick={() => void toggleFullscreen()}>
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            {fullscreen ? '退出全屏' : '全屏'}
          </button>
          <button type="button" onClick={onExit}>
            <ArrowLeft size={14} /> 返回编辑模式
          </button>
        </div>
      </header>

      {editMode && (
        <div className="report-text-format-bar" role="toolbar" aria-label="汇报文字格式">
          <span className="report-format-label">文字格式</span>
          <button
            type="button"
            title="加粗 Ctrl+B"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => applyInlineCommand('bold')}
          >
            <Bold size={13} />
          </button>
          <button
            type="button"
            title="斜体 Ctrl+I"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => applyInlineCommand('italic')}
          >
            <Italic size={13} />
          </button>
          <span className="report-format-divider" />
          {[
            ['#172033', '深色'],
            ['#0b4c91', '蓝色'],
            ['#c62828', '红色'],
            ['#2e7d32', '绿色'],
            ['#d97706', '橙色'],
            ['#ffffff', '白色'],
          ].map(([value, label]) => (
            <button
              type="button"
              key={value}
              className="report-color-swatch"
              title={`文字颜色：${label}`}
              style={{ background: value }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => applyInlineColor(value)}
            />
          ))}
          <span className="report-format-divider" />
          {[8, 9, 10, 11, 12, 14, 16].map((size) => (
            <button
              type="button"
              key={size}
              className="report-font-size"
              title={`字号 ${size}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => applyInlineFontSize(size)}
            >
              {size}
            </button>
          ))}
          <span className="report-format-hint">
            文字格式直接选字；单元格格式单击选区、Shift+单击多选 · Alt+Enter 换行
          </span>
          <span className="report-format-divider" />
          <div id="report-cell-format-slot" className="report-cell-format-slot" />
        </div>
      )}

      <nav className="report-navigation" aria-label="项目与议程导航">
        <button
          type="button"
          className={`report-navigation-tab ${current?.kind === 'agenda' ? 'active' : ''}`}
          onClick={() => setActiveIndex(1)}
          aria-current={current?.kind === 'agenda' ? 'page' : undefined}
        >
          <List size={14} />
          <span>{copy.agenda}</span>
        </button>
        <span className="report-navigation-divider" />
        <span className="report-navigation-level-label">{copy.projects}</span>
        {meeting.projects.map((project, index) => (
          <button
            type="button"
            key={project.id}
            className={`report-navigation-tab report-project-tab ${
              navigationProjectId === project.id ? 'active' : ''
            }`}
            title={project.name}
            onClick={() => jumpProject(project.id)}
            aria-current={navigationProjectId === project.id ? 'location' : undefined}
          >
            <Layers3 size={14} />
            <b>{String(index + 1).padStart(2, '0')}</b>
            <span>{project.name}</span>
          </button>
        ))}
      </nav>
      {activeSlideNav.length > 0 && (
        <nav className="report-page-nav" aria-label="当前项目页面导航">
          <span className="report-page-nav-label">{copy.pages}</span>
          {activeSlideNav.map((item) => {
            const dropHint =
              pageDropHint && pageDropHint.id === item.pageId
                ? pageDropHint.after
                  ? 'drop-after'
                  : 'drop-before'
                : ''
            return (
            <button
              type="button"
              key={item.key}
              data-page-id={item.pageId}
              className={`${activeIndex === item.index ? 'active' : ''} ${
                draggedReportPageId === item.pageId ? 'dragging' : ''
              } ${dropHint}`}
              onClick={() => setActiveIndex(item.index)}
              aria-current={activeIndex === item.index ? 'page' : undefined}
              draggable={editMode && Boolean(item.pageId)}
              title={
                editMode && item.pageId
                  ? '拖拽调整页面顺序'
                  : item.label
              }
              onDragStart={(event) => {
                if (!editMode || !item.pageId) {
                  event.preventDefault()
                  return
                }
                event.stopPropagation()
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('application/x-deck-report-page', String(item.pageId))
                setDraggedReportPageId(item.pageId)
              }}
              onDragOver={(event) => {
                if (!editMode || !item.pageId) return
                if (draggedReportPageId === item.pageId) return
                event.preventDefault()
                event.stopPropagation()
                const rect = event.currentTarget.getBoundingClientRect()
                setPageDropHint({
                  id: item.pageId,
                  after: event.clientX > rect.left + rect.width / 2,
                })
              }}
              onDrop={(event) => {
                const transferId = Number(
                  event.dataTransfer.getData('application/x-deck-report-page'),
                )
                const draggedId = draggedReportPageId ?? (
                  Number.isFinite(transferId) && transferId > 0 ? transferId : null
                )
                if (!editMode || !draggedId || !item.pageId) return
                event.preventDefault()
                event.stopPropagation()
                const after = pageDropHint?.id === item.pageId
                  ? pageDropHint.after
                  : false
                void moveReportPage(draggedId, item.pageId, after)
              }}
              onDragEnd={() => {
                setDraggedReportPageId(null)
                setPageDropHint(null)
              }}
            >
              {editMode && item.pageId && <GripVertical className="report-page-drag-grip" size={11} />}
              <span className="report-page-badge">{item.orderLabel}</span>
              <PageTypeIcon page={item.page} label={item.label} size={12} />
              <span className="report-page-label">{item.label}</span>
              {item.statusLabel && (
                <em className="report-page-status-badge">{item.statusLabel}</em>
              )}
            </button>
            )
          })}
        </nav>
      )}
      {fullscreen && (
        <div className="report-floating-actions">
          <button
            type="button"
            title="撤销"
            disabled={!undoStack.length || saveState === 'saving'}
            onClick={() => void undo()}
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            title="重做"
            disabled={!redoStack.length || saveState === 'saving'}
            onClick={() => void redo()}
          >
            <Redo2 size={14} />
          </button>
          <EditToggle active={editMode} floating onToggle={toggleEditMode} />
        </div>
      )}
      {editError && (
        <div className="report-edit-error" role="alert">
          <span>{editError}</span>
          <button
            type="button"
            aria-label="关闭编辑错误提示"
            onClick={() => {
              setEditError('')
              setSaveState('idle')
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      <main className="report-stage" ref={stageRef}>
        {!slides.length ? (
          <div className="report-loading">{copy.preparing}</div>
        ) : (
          <div
            className="report-scaled-frame"
            style={{
              width: SLIDE_WIDTH * zoom,
              height: SLIDE_HEIGHT * zoom,
            }}
          >
            <div
              className="report-slide"
              style={{ transform: `scale(${zoom})` }}
              data-slide-kind={current?.kind}
            >
              {current?.kind === 'cover' && <Cover meeting={meeting} />}
              {current?.kind === 'agenda' && (
                <Agenda meeting={meeting} copy={copy} onJump={jumpProject} />
              )}
              {current?.kind === 'divider' && (
                <Divider title={current.title} />
              )}
              {current?.kind === 'content' && (
                <ContentPage
                  project={current.project}
                  page={current.page}
                  flow={current.flow}
                  locale={reportLocale(meeting.country)}
                  editMode={editMode}
                  saving={saveState === 'saving'}
                  onColumnWidthsChange={commitColumnWidths}
                  onRowHeightChange={commitRowHeight}
                  onCellTextChange={commitCellText}
                  onCellStylesChange={commitCellStyles}
                  onHeaderRowChange={toggleHeaderRow}
                  onTextBlockChange={commitTextBlock}
                  onHeaderLabelChange={commitHeaderLabel}
                  onPageTitleChange={commitPageTitle}
                  onSummaryNoteChange={commitSummaryNote}
                  onImageLayoutChange={commitImageLayout}
                  onMoveBlock={moveContentBlock}
                  onResizeActivityChange={(active) => {
                    resizingColumnRef.current = active
                  }}
                />
              )}
            </div>
          </div>
        )}
        {editMode && current?.kind === 'content' && (
          <div className="report-edit-tip">
            可直接修改文字、拖动行列边界、调整图片和内容顺序；Alt+Enter 换行，修改自动保存
          </div>
        )}
      </main>

      <footer className="report-footer">
        <span>表格汇报 Web · 自动排版</span>
        <div>
          <button type="button" disabled={activeIndex === 0} onClick={() => go(-1)}>
            <ArrowLeft size={15} />
          </button>
          <span>
            {Math.min(activeIndex + 1, slides.length)} / {slides.length}
          </span>
          <button
            type="button"
            disabled={activeIndex >= slides.length - 1}
            onClick={() => go(1)}
          >
            <ArrowRight size={15} />
          </button>
        </div>
        <span>{fullscreen ? 'Esc to exit · ← → to navigate' : '16:9 presentation mode'}</span>
      </footer>

      {fullscreen && (
        <>
          <button
            type="button"
            className="report-arrow left"
            aria-label="Previous page"
            disabled={activeIndex === 0}
            onClick={() => go(-1)}
          >
            <ArrowLeft size={28} />
          </button>
          <button
            type="button"
            className="report-arrow right"
            aria-label="Next page"
            disabled={activeIndex >= slides.length - 1}
            onClick={() => go(1)}
          >
            <ArrowRight size={28} />
          </button>
        </>
      )}
    </div>
  )
}

function Cover({ meeting }: { meeting: Meeting }) {
  const copy = reportCopy(meeting.country, meeting.projects.length, 0)
  return (
    <section className="slide-cover">
      <div className="cover-band" />
      <div className="cover-cyan" />
      <div className="cover-yellow" />
      <div className="cover-dots">
        <i />
        <i />
      </div>
      <div className="cover-copy">
        <p>网页汇报 · {meeting.meeting_date?.slice(0, 4) ?? 'REPORT'}</p>
        <h1>{meeting.name}</h1>
        <div>
          <span>{meeting.meeting_date ?? copy.noDate}</span>
          <i />
          <span>{copy.projectUnit}</span>
        </div>
      </div>
      <BrandMark dark />
    </section>
  )
}

function Agenda({
  meeting,
  copy,
  onJump,
}: {
  meeting: Meeting
  copy: ReturnType<typeof reportCopy>
  onJump: (id: number) => void
}) {
  const items = defaultAgendaItems(meeting).filter(
    (entry) => entry.kind === 'project' || entry.text.trim(),
  )
  const projectNumbers = agendaProjectNumbers(items)
  const hasParentHeadings = items.some((entry) => entry.kind === 'custom')
  return (
    <section className="slide-agenda">
      <aside>
        <BrandMark dark />
        <div>
          <p>{copy.meetingAgenda}</p>
          <strong>{meeting.meeting_date?.slice(0, 7) ?? '网页汇报'}</strong>
        </div>
      </aside>
      <main>
        <header>
          <div>
            <p>{copy.meetingAgenda}</p>
            <h2>{copy.agenda}</h2>
          </div>
          <span>
            {meeting.meeting_date}
            <br />
            {copy.projectUnit}
          </span>
        </header>
        <div className={`agenda-list ${hasParentHeadings ? 'has-parent-headings' : ''}`}>
          {items.map((item) => {
            const project =
              item.kind === 'project'
                ? meeting.projects.find(
                    (candidate) => candidate.id === item.project_id,
                  )
                : undefined
            const label = project?.name ?? (item.kind === 'custom' ? item.text : '')
            if (item.kind === 'custom') {
              return (
                <div className="agenda-list-heading" key={item.id}>
                  <strong>{label}</strong>
                </div>
              )
            }
            return (
            <button
              type="button"
              key={item.id}
              onClick={() => project && onJump(project.id)}
            >
              <span>
                {String(projectNumbers.get(item.id) ?? 0).padStart(2, '0')}
              </span>
              <strong>{label}</strong>
              <small>
                {project
                  ? project.kind === 'cn'
                    ? copy.projectKindCn
                    : copy.projectKindOverseas
                  : copy.agenda}
              </small>
            </button>
            )
          })}
        </div>
        <footer>
          <span>多表格自动排版</span>
          <span>网页汇报</span>
        </footer>
      </main>
    </section>
  )
}

function Divider({ title }: { title: string }) {
  return (
    <section className="slide-divider" data-divider-title={title}>
      <svg
        className="divider-shape"
        viewBox="0 0 1280 720"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M748 0H1280V290H1134L1243 352L1046 720C841 567 683 495 615 445C580 419 557 385 557 343C557 128 650 86 748 0Z"
          fill="#ffed75"
        />
      </svg>
      <div className="divider-copy">
        <h2>{title}</h2>
      </div>
      <div className="divider-mark">
        <strong>表格汇报</strong>
        <span>TABLE DECK</span>
      </div>
    </section>
  )
}

function ContentPage({
  project,
  page,
  flow,
  locale,
  editMode,
  saving,
  onColumnWidthsChange,
  onRowHeightChange,
  onCellTextChange,
  onCellStylesChange,
  onHeaderRowChange,
  onTextBlockChange,
  onHeaderLabelChange,
  onPageTitleChange,
  onSummaryNoteChange,
  onImageLayoutChange,
  onMoveBlock,
  onResizeActivityChange,
}: {
  project: Project
  page: Page
  flow: ReportFlowPage
  locale: ReturnType<typeof reportLocale>
  editMode: boolean
  saving: boolean
  onColumnWidthsChange: (
    pageId: number,
    tableId: string,
    columnWidths: number[],
  ) => Promise<void>
  onRowHeightChange: (
    pageId: number,
    tableId: string,
    sourceRow: number,
    height: number,
  ) => Promise<void>
  onCellTextChange: (
    pageId: number,
    tableId: string,
    sourceRow: number,
    column: number,
    text: string,
    html: string,
  ) => Promise<void>
  onCellStylesChange: (
    pageId: number,
    tableId: string,
    sourceRows: number[],
    left: number,
    right: number,
    patch: Partial<CellStyle>,
  ) => Promise<void>
  onHeaderRowChange: (
    pageId: number,
    tableId: string,
    sourceRow: number,
  ) => Promise<void>
  onTextBlockChange: (page: Page, textId: string, value: string) => Promise<void>
  onHeaderLabelChange: (page: Page, value: string) => Promise<void>
  onPageTitleChange: (page: Page, value: string) => Promise<void>
  onSummaryNoteChange: (page: Page, value: string) => Promise<void>
  onImageLayoutChange: (
    page: Page,
    assetId: number,
    layout: ImageLayout,
  ) => Promise<void>
  onMoveBlock: (
    page: Page,
    sourceKey: string,
    direction: -1 | 1,
  ) => Promise<void>
  onResizeActivityChange: (active: boolean) => void
}) {
  const headerLabel = effectiveReportHeaderLabel(page, project.name)
  const order = reportContentOrder(page)
  const textEditing = editMode && !saving
  return (
    <section className="slide-content">
      <div className="content-ring" />
      <div className="content-square" />
      <header>
        <div>
          {(headerLabel || editMode) && (
            <h2>
              <EditableReportText
                value={headerLabel}
                enabled={textEditing}
                multiline={false}
                className="report-header-editor"
                placeholder="输入汇报页标题"
                onCommit={(value) => onHeaderLabelChange(page, value)}
              />
              {flow.continued && (
                <span className="report-continuation-label">
                  {' '}
                  · {locale === 'zh' ? '续页' : 'continued'}
                </span>
              )}
            </h2>
          )}
        </div>
        <BrandMark dark />
      </header>
      <main>
        {flow.blocks.map((block, index) => (
          <Block
            key={`${block.spec.key}-${index}`}
            block={block}
            last={index === flow.blocks.length - 1}
            page={page}
            editMode={editMode}
            saving={saving}
            canMoveUp={
              Boolean(block.spec.sourceKey) &&
              order.indexOf(block.spec.sourceKey ?? '') > 0
            }
            canMoveDown={
              Boolean(block.spec.sourceKey) &&
              order.indexOf(block.spec.sourceKey ?? '') >= 0 &&
              order.indexOf(block.spec.sourceKey ?? '') < order.length - 1
            }
            onColumnWidthsChange={onColumnWidthsChange}
            onRowHeightChange={onRowHeightChange}
            onCellTextChange={onCellTextChange}
            onCellStylesChange={onCellStylesChange}
            onHeaderRowChange={onHeaderRowChange}
            onTextBlockChange={onTextBlockChange}
            onSummaryNoteChange={onSummaryNoteChange}
            onImageLayoutChange={onImageLayoutChange}
            onMoveBlock={onMoveBlock}
            onResizeActivityChange={onResizeActivityChange}
          />
        ))}
      </main>
      <footer>
        <span>表格汇报 Web · 自动排版</span>
        <span>
          <EditableReportText
            value={page.title}
            enabled={textEditing}
            multiline={false}
            className="report-page-title-editor"
            placeholder="页面标签"
            onCommit={(value) => onPageTitleChange(page, value)}
          />
        </span>
      </footer>
    </section>
  )
}

function Block({
  block,
  last,
  page,
  editMode,
  saving,
  canMoveUp,
  canMoveDown,
  onColumnWidthsChange,
  onRowHeightChange,
  onCellTextChange,
  onCellStylesChange,
  onHeaderRowChange,
  onTextBlockChange,
  onSummaryNoteChange,
  onImageLayoutChange,
  onMoveBlock,
  onResizeActivityChange,
}: {
  block: ReportBlockPlacement
  last: boolean
  page: Page
  editMode: boolean
  saving: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  onColumnWidthsChange: (
    pageId: number,
    tableId: string,
    columnWidths: number[],
  ) => Promise<void>
  onRowHeightChange: (
    pageId: number,
    tableId: string,
    sourceRow: number,
    height: number,
  ) => Promise<void>
  onCellTextChange: (
    pageId: number,
    tableId: string,
    sourceRow: number,
    column: number,
    text: string,
    html: string,
  ) => Promise<void>
  onCellStylesChange: (
    pageId: number,
    tableId: string,
    sourceRows: number[],
    left: number,
    right: number,
    patch: Partial<CellStyle>,
  ) => Promise<void>
  onHeaderRowChange: (
    pageId: number,
    tableId: string,
    sourceRow: number,
  ) => Promise<void>
  onTextBlockChange: (page: Page, textId: string, value: string) => Promise<void>
  onSummaryNoteChange: (page: Page, value: string) => Promise<void>
  onImageLayoutChange: (
    page: Page,
    assetId: number,
    layout: ImageLayout,
  ) => Promise<void>
  onMoveBlock: (
    page: Page,
    sourceKey: string,
    direction: -1 | 1,
  ) => Promise<void>
  onResizeActivityChange: (active: boolean) => void
}) {
  const style = block.flex
    ? { flex: `1 1 ${block.height}px`, minHeight: Math.min(block.height, 100) }
    : { flex: `${last ? 1 : 0} 0 ${block.height}px`, minHeight: 0 }
  const sourceKey = block.spec.sourceKey
  const orderControls =
    editMode && sourceKey ? (
      <div className="report-block-order-controls" aria-label="调整内容顺序">
        <button
          type="button"
          title="内容块上移"
          disabled={!canMoveUp || saving}
          onClick={() => void onMoveBlock(page, sourceKey, -1)}
        >
          <ArrowUp size={12} />
        </button>
        <button
          type="button"
          title="内容块下移"
          disabled={!canMoveDown || saving}
          onClick={() => void onMoveBlock(page, sourceKey, 1)}
        >
          <ArrowDown size={12} />
        </button>
      </div>
    ) : null
  if (block.spec.kind === 'table' && block.spec.table) {
    return (
      <div
        className={`report-block report-table-block ${
          editMode ? 'is-editing' : ''
        }`}
        style={style}
      >
        {orderControls}
        <ReportTable
          table={block.spec.table}
          variant={block.spec.variant ?? 'default'}
          font={block.tableFont ?? 10}
          rowHeights={block.rowHeights}
          sourceRows={block.spec.sourceRows}
          sourcePageId={block.spec.sourcePageId}
          sourceTableId={block.spec.sourceTableId}
          tableEditMode={editMode}
          textEditMode={editMode && !saving}
          saving={saving}
          onColumnWidthsChange={onColumnWidthsChange}
          onRowHeightChange={onRowHeightChange}
          onCellTextChange={onCellTextChange}
          onCellStylesChange={onCellStylesChange}
          onHeaderRowChange={onHeaderRowChange}
          onResizeActivityChange={onResizeActivityChange}
        />
      </div>
    )
  }
  if (block.spec.kind === 'text') {
    const fixedSummaryNote = block.spec.key === 'summary-fixed-note'
    return (
      <div
        className={`report-block report-text-block ${
          fixedSummaryNote ? 'report-summary-note-block' : ''
        } ${editMode ? 'is-editing' : ''}`}
        style={style}
      >
        {fixedSummaryNote ? null : orderControls}
        <EditableReportText
          value={block.spec.text ?? ''}
          enabled={editMode && !saving}
          multiline
          className={`report-text ${fixedSummaryNote ? 'report-summary-note' : ''}`}
          style={{ fontSize: block.textFont ?? 11, lineHeight: 1.45 }}
          placeholder="输入说明、结论或备注"
          onCommit={(value) => {
            if (fixedSummaryNote) return onSummaryNoteChange(page, value)
            return onTextBlockChange(page, block.spec.sourceKey?.replace(/^text:/, '') ?? '', value)
          }}
        />
      </div>
    )
  }
  if (block.spec.asset) {
    const width = Math.max(25, Math.min(100, block.spec.imageWidth ?? 100))
    const align = block.spec.imageAlign ?? 'center'
    return (
      <ReportImageBlock
        asset={block.spec.asset}
        width={width}
        align={align}
        imageEditMode={editMode && !saving}
        style={style}
        orderControls={orderControls}
        onLayoutChange={(layout) =>
          onImageLayoutChange(page, block.spec.asset!.id, layout)
        }
      />
    )
  }
  return null
}

function EditableReportText({
  value,
  html,
  enabled,
  rich = false,
  multiline = true,
  className = '',
  style,
  placeholder,
  onCommit,
}: {
  value: string
  html?: string
  enabled: boolean
  rich?: boolean
  multiline?: boolean
  className?: string
  style?: React.CSSProperties
  placeholder?: string
  onCommit: (text: string, html: string) => Promise<void>
}) {
  const initialHtml = html ?? plainTextToHtml(value)
  const initialHtmlRef = useRef(initialHtml)
  const cancelledRef = useRef(false)
  const nodeRef = useRef<HTMLDivElement | HTMLSpanElement | null>(null)
  const Tag = (multiline ? 'div' : 'span') as 'div' | 'span'

  useEffect(() => {
    initialHtmlRef.current = initialHtml
  }, [initialHtml])

  useLayoutEffect(() => {
    const node = nodeRef.current
    if (!node || document.activeElement === node) return
    setRichHtml(node, initialHtml)
  }, [initialHtml])

  return (
    <Tag
      className={`${className} report-editable-text ${enabled ? 'is-editable' : ''}`}
      style={style}
      contentEditable={enabled}
      suppressContentEditableWarning
      spellCheck={false}
      role={enabled ? 'textbox' : undefined}
      aria-multiline={multiline}
      data-report-text-editor={enabled ? 'true' : undefined}
      data-report-rich-editor={enabled && rich ? 'true' : undefined}
      data-placeholder={placeholder}
      ref={(node) => {
        nodeRef.current = node
      }}
      onPaste={(event) => {
        if (!enabled) return
        event.preventDefault()
        event.stopPropagation()
        insertPlainText(event.clipboardData.getData('text/plain'))
      }}
      onBlur={(event) => {
        if (!enabled) return
        const target = event.currentTarget
        if (cancelledRef.current) {
          cancelledRef.current = false
          setRichHtml(target, initialHtmlRef.current)
          return
        }
        const text = editablePlainText(target)
        const currentHtml = target.innerHTML
        if (text === value && currentHtml === initialHtmlRef.current) return
        void onCommit(text, currentHtml).catch(() => {
          setRichHtml(target, initialHtmlRef.current)
        })
      }}
      onKeyDown={(event) => {
        if (!enabled) return
        const command = event.ctrlKey || event.metaKey
        const key = event.key.toLowerCase()
        if (rich && command && key === 'b') {
          event.preventDefault()
          event.stopPropagation()
          document.execCommand('styleWithCSS', false, 'true')
          document.execCommand('bold')
          return
        }
        if (rich && command && key === 'i') {
          event.preventDefault()
          event.stopPropagation()
          document.execCommand('styleWithCSS', false, 'true')
          document.execCommand('italic')
          return
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          cancelledRef.current = true
          event.currentTarget.blur()
          return
        }
        if (event.key === 'Enter' && event.altKey && multiline) {
          event.preventDefault()
          event.stopPropagation()
          insertLineBreak()
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.blur()
          return
        }
        if (event.key === 'Tab') {
          const editors = Array.from(
            document.querySelectorAll<HTMLElement>('[data-report-text-editor="true"]'),
          )
          const index = editors.indexOf(event.currentTarget)
          const next = editors[index + (event.shiftKey ? -1 : 1)]
          if (!next) return
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.blur()
          window.requestAnimationFrame(() => next.focus({ preventScroll: true }))
        }
      }}
    />
  )
}

function ReportImageBlock({
  asset,
  width,
  align,
  imageEditMode,
  style,
  orderControls,
  onLayoutChange,
}: {
  asset: Asset
  width: number
  align: ImageAlign
  imageEditMode: boolean
  style: React.CSSProperties
  orderControls: React.ReactNode
  onLayoutChange: (layout: ImageLayout) => Promise<void>
}) {
  const [draftWidth, setDraftWidth] = useState(width)
  useEffect(() => setDraftWidth(width), [width])

  const commitWidth = async () => {
    if (Math.abs(draftWidth - width) < 0.5) return
    try {
      await onLayoutChange({ width: draftWidth, align })
    } catch {
      setDraftWidth(width)
    }
  }

  const setAlign = async (nextAlign: ImageAlign) => {
    if (nextAlign === align) return
    try {
      await onLayoutChange({ width: draftWidth, align: nextAlign })
    } catch {
      setDraftWidth(width)
    }
  }

  return (
    <div
      className={`report-block report-image report-image-${align} ${
        imageEditMode ? 'is-editing' : ''
      }`}
      style={style}
    >
      {orderControls}
      <img
        src={assetUrl(asset)}
        alt={asset.filename ?? 'Report evidence'}
        style={{ width: `${draftWidth}%` }}
      />
      {imageEditMode && (
        <div className="report-image-controls">
          <label>
            <span>宽度</span>
            <input
              type="range"
              min="25"
              max="100"
              step="5"
              value={draftWidth}
              onChange={(event) => setDraftWidth(Number(event.target.value))}
              onPointerUp={() => void commitWidth()}
              onKeyUp={(event) => {
                if (event.key.startsWith('Arrow')) void commitWidth()
              }}
            />
            <strong>{draftWidth}%</strong>
          </label>
          <div>
            {(
              [
                ['left', AlignLeft, '左对齐'],
                ['center', AlignCenter, '居中'],
                ['right', AlignRight, '右对齐'],
              ] as const
            ).map(([value, Icon, label]) => (
              <button
                type="button"
                key={value}
                className={align === value ? 'active' : ''}
                title={label}
                onClick={() => void setAlign(value)}
              >
                <Icon size={12} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function ReportTable({
  table,
  variant,
  font,
  rowHeights,
  sourceRows,
  sourcePageId,
  sourceTableId,
  tableEditMode,
  textEditMode,
  saving,
  onColumnWidthsChange,
  onRowHeightChange,
  onCellTextChange,
  onCellStylesChange,
  onHeaderRowChange,
  onResizeActivityChange,
}: {
  table: FlexibleTable
  variant: TableVariant
  font: number
  rowHeights?: number[]
  sourceRows?: number[]
  sourcePageId?: number
  sourceTableId?: string
  tableEditMode: boolean
  textEditMode: boolean
  saving: boolean
  onColumnWidthsChange: (
    pageId: number,
    tableId: string,
    columnWidths: number[],
  ) => Promise<void>
  onRowHeightChange: (
    pageId: number,
    tableId: string,
    sourceRow: number,
    height: number,
  ) => Promise<void>
  onCellTextChange: (
    pageId: number,
    tableId: string,
    sourceRow: number,
    column: number,
    text: string,
    html: string,
  ) => Promise<void>
  onCellStylesChange: (
    pageId: number,
    tableId: string,
    sourceRows: number[],
    left: number,
    right: number,
    patch: Partial<CellStyle>,
  ) => Promise<void>
  onHeaderRowChange: (
    pageId: number,
    tableId: string,
    sourceRow: number,
  ) => Promise<void>
  onResizeActivityChange: (active: boolean) => void
}) {
  const columns = Math.max(1, ...table.rows.map((row) => row.length))
  const tableRef = useRef<HTMLTableElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const selectionTokenRef = useRef({})
  const selectingRef = useRef(false)
  const cleanupResizeRef = useRef<(() => void) | null>(null)
  const [previewWidths, setPreviewWidths] = useState<number[] | null>(null)
  const [previewRowHeights, setPreviewRowHeights] = useState<Record<number, number>>({})
  const [measuredBoundaries, setMeasuredBoundaries] = useState<number[]>([])
  const [measuredRowBounds, setMeasuredRowBounds] = useState<number[]>([])
  const [activeResize, setActiveResize] = useState<number | null>(null)
  const [activeRowResize, setActiveRowResize] = useState<number | null>(null)
  const [resizeLabel, setResizeLabel] = useState('')
  const [rowResizeLabel, setRowResizeLabel] = useState('')
  const [selection, setSelection] = useState<TableGridSelection | null>(null)
  const headers = new Set(table.header_rows ?? [0])
  const firstHeaderRow = headers.size ? Math.min(...headers) : 0
  const autoColumn = table.auto_schedule?.column
  const selectionBounds = selection ? tableSelectionBounds(selection) : null
  const focusRow = selection?.focus.row
  const focusColumn = selection?.focus.column
  const focusStyle =
    focusRow === undefined || focusColumn === undefined
      ? undefined
      : effectiveReportCellStyle(
          table,
          variant,
          focusRow,
          focusColumn,
          headers.has(focusRow),
        )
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
  const widths = useMemo(
    () => previewWidths ?? reportColumnWidths(table, columns),
    [columns, previewWidths, table],
  )
  const widthTotal = widths?.reduce((sum, value) => sum + Math.max(1, value), 0) ?? 0
  const boundaries =
    measuredBoundaries.length === columns + 1
      ? measuredBoundaries
      : widths
        ? columnBoundariesFromWidths(widths)
        : measuredBoundaries

  useEffect(() => {
    setPreviewWidths(null)
    setPreviewRowHeights({})
    setActiveResize(null)
    setActiveRowResize(null)
    setResizeLabel('')
    setRowResizeLabel('')
    setSelection(null)
    selectingRef.current = false
  }, [sourceTableId, table.id])

  useEffect(() => {
    const finishSelection = () => {
      selectingRef.current = false
    }
    const clearOtherSelection = (event: Event) => {
      if ((event as CustomEvent<unknown>).detail !== selectionTokenRef.current) {
        setSelection(null)
      }
    }
    window.addEventListener('pointerup', finishSelection)
    window.addEventListener('pointercancel', finishSelection)
    window.addEventListener('deck-report-cell-selection', clearOtherSelection)
    return () => {
      window.removeEventListener('pointerup', finishSelection)
      window.removeEventListener('pointercancel', finishSelection)
      window.removeEventListener('deck-report-cell-selection', clearOtherSelection)
    }
  }, [])

  useEffect(
    () => () => {
      cleanupResizeRef.current?.()
    },
    [],
  )

  useEffect(() => {
    if (!tableEditMode || !tableRef.current || !wrapperRef.current) return
    const element = tableRef.current
    const wrapper = wrapperRef.current
    const update = () => {
      setMeasuredBoundaries(measuredColumnBoundaries(element, wrapper, columns))
      const tableRect = element.getBoundingClientRect()
      const wrapperRect = wrapper.getBoundingClientRect()
      const scale = element.offsetWidth
        ? Math.max(0.01, tableRect.width / element.offsetWidth)
        : 1
      setMeasuredRowBounds([
        0,
        ...Array.from(element.rows).map(
          (row) =>
            (row.getBoundingClientRect().bottom - wrapperRect.top) / scale,
        ),
      ])
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    observer.observe(wrapper)
    return () => observer.disconnect()
  }, [columns, tableEditMode, widths])

  const startColumnResize = (
    event: ReactPointerEvent<HTMLButtonElement>,
    column: number,
  ) => {
    if (
      !tableEditMode ||
      saving ||
      !sourcePageId ||
      !sourceTableId ||
      !onColumnWidthsChange
    ) {
      return
    }
    const tableElement = tableRef.current
    if (!tableElement) return
    cleanupResizeRef.current?.()

    event.preventDefault()
    event.stopPropagation()
    const baseWidths =
      widths ??
      widthsFromColumnBoundaries(
        measuredBoundaries.length === columns + 1
          ? measuredBoundaries
          : Array.from(
              { length: columns + 1 },
              (_, index) => (index / columns) * 100,
            ),
      )
    const baseTotal = baseWidths.reduce((sum, value) => sum + value, 0)
    const pairTotal = baseWidths[column] + baseWidths[column + 1]
    const minimum = Math.min(REPORT_MIN_COLUMN_WIDTH, pairTotal / 3)
    const startLeft = baseWidths[column]
    const startX = event.clientX
    const tableWidth = tableElement.getBoundingClientRect().width
    if (tableWidth < 1 || !Number.isFinite(pairTotal)) return

    let latest = baseWidths
    let finished = false
    setActiveResize(column)
    setPreviewWidths(baseWidths)
    onResizeActivityChange(true)

    const cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', onKey, true)
      cleanupResizeRef.current = null
    }

    const move = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault()
      const delta = ((moveEvent.clientX - startX) / tableWidth) * baseTotal
      const nextLeft = Math.max(
        minimum,
        Math.min(pairTotal - minimum, startLeft + delta),
      )
      const next = [...baseWidths]
      next[column] = nextLeft
      next[column + 1] = pairTotal - nextLeft
      latest = next
      setPreviewWidths(next)
      const leftPercent = (nextLeft / Math.max(1, baseTotal)) * 100
      const rightPercent =
        ((pairTotal - nextLeft) / Math.max(1, baseTotal)) * 100
      setResizeLabel(
        `第 ${column + 1} / ${column + 2} 列 · ${leftPercent.toFixed(0)}% / ${rightPercent.toFixed(0)}%`,
      )
    }

    const cancel = () => {
      if (finished) return
      finished = true
      cleanup()
      setActiveResize(null)
      setResizeLabel('')
      setPreviewWidths(null)
      onResizeActivityChange(false)
    }

    const onKey = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== 'Escape') return
      keyEvent.preventDefault()
      keyEvent.stopPropagation()
      cancel()
    }

    const finish = async () => {
      if (finished) return
      finished = true
      cleanup()
      setActiveResize(null)
      setResizeLabel('')
      onResizeActivityChange(false)
      const rounded = latest.map((value) => Math.round(value * 100) / 100)
      const changed = rounded.some(
        (value, index) => Math.abs(value - baseWidths[index]) >= 0.5,
      )
      if (!changed) {
        setPreviewWidths(null)
        return
      }
      setPreviewWidths(rounded)
      try {
        await onColumnWidthsChange(sourcePageId, sourceTableId, rounded)
      } catch {
        setPreviewWidths(null)
      }
    }

    cleanupResizeRef.current = cleanup
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', onKey, true)
  }

  const startRowResize = (
    event: ReactPointerEvent<HTMLButtonElement>,
    rowIndex: number,
  ) => {
    if (
      !tableEditMode ||
      saving ||
      !sourcePageId ||
      !sourceTableId ||
      !onRowHeightChange
    ) {
      return
    }
    const tableElement = tableRef.current
    const rowElement = tableElement?.rows[rowIndex]
    if (!tableElement || !rowElement) return
    cleanupResizeRef.current?.()
    event.preventDefault()
    event.stopPropagation()
    const rect = tableElement.getBoundingClientRect()
    const scale = tableElement.offsetWidth
      ? Math.max(0.01, rect.width / tableElement.offsetWidth)
      : 1
    const startHeight = rowElement.getBoundingClientRect().height / scale
    const startY = event.clientY
    let latestHeight = startHeight
    let finished = false
    setActiveRowResize(rowIndex)
    setPreviewRowHeights((current) => ({ ...current, [rowIndex]: startHeight }))
    onResizeActivityChange(true)

    const cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', onKey, true)
      cleanupResizeRef.current = null
    }
    const move = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault()
      latestHeight = Math.max(
        16,
        Math.min(260, startHeight + (moveEvent.clientY - startY) / scale),
      )
      setPreviewRowHeights((current) => ({
        ...current,
        [rowIndex]: latestHeight,
      }))
      setRowResizeLabel(
        `第 ${rowIndex + 1} 行 · ${Math.round(latestHeight)}px`,
      )
    }
    const cancel = () => {
      if (finished) return
      finished = true
      cleanup()
      setActiveRowResize(null)
      setRowResizeLabel('')
      setPreviewRowHeights({})
      onResizeActivityChange(false)
    }
    const onKey = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== 'Escape') return
      keyEvent.preventDefault()
      keyEvent.stopPropagation()
      cancel()
    }
    const finish = async () => {
      if (finished) return
      finished = true
      cleanup()
      setActiveRowResize(null)
      setRowResizeLabel('')
      onResizeActivityChange(false)
      if (Math.abs(latestHeight - startHeight) < 0.5) {
        setPreviewRowHeights({})
        return
      }
      const sourceRow = sourceRows?.[rowIndex] ?? rowIndex
      try {
        await onRowHeightChange(
          sourcePageId,
          sourceTableId,
          sourceRow,
          latestHeight,
        )
      } catch {
        setPreviewRowHeights({})
      }
    }
    cleanupResizeRef.current = cleanup
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', onKey, true)
  }

  const startCellSelection = (
    point: TableGridPoint,
    extend: boolean,
    enableDrag: boolean,
  ) => {
    selectingRef.current = enableDrag
    window.dispatchEvent(
      new CustomEvent('deck-report-cell-selection', {
        detail: selectionTokenRef.current,
      }),
    )
    setSelection((current) => ({
      anchor: extend && current ? current.anchor : point,
      focus: point,
    }))
  }

  const selectCellFromPointer = (
    event: ReactPointerEvent<HTMLTableCellElement>,
    point: TableGridPoint,
  ) => {
    if (
      !tableEditMode ||
      saving ||
      !sourcePageId ||
      !sourceTableId ||
      point.column === autoColumn
    ) {
      return
    }
    const target = event.target as HTMLElement
    if (target.closest('[contenteditable="true"]') && !event.shiftKey) {
      startCellSelection(point, false, false)
      return
    }
    event.preventDefault()
    event.stopPropagation()
    startCellSelection(point, event.shiftKey, true)
  }

  const enterCellDuringSelection = (point: TableGridPoint) => {
    if (!selectingRef.current || point.column === autoColumn) return
    setSelection((current) =>
      current ? { ...current, focus: point } : { anchor: point, focus: point },
    )
  }

  const selectedSourceRows = selectionBounds
    ? Array.from(
        { length: selectionBounds.bottom - selectionBounds.top + 1 },
        (_, offset) => sourceRows?.[selectionBounds.top + offset] ?? selectionBounds.top + offset,
      )
    : []
  const focusSourceRow =
    focusRow === undefined ? undefined : (sourceRows?.[focusRow] ?? focusRow)

  const applySelectedCellStyle = (patch: Partial<CellStyle>) => {
    if (
      !selectionBounds ||
      !selectedSourceRows.length ||
      !sourcePageId ||
      !sourceTableId
    ) {
      return
    }
    void onCellStylesChange(
      sourcePageId,
      sourceTableId,
      selectedSourceRows,
      selectionBounds.left,
      selectionBounds.right,
      patch,
    )
  }

  const toggleSelectedHeader = () => {
    if (!sourcePageId || !sourceTableId || focusSourceRow === undefined) return
    void onHeaderRowChange(sourcePageId, sourceTableId, focusSourceRow)
  }

  const focusFill = focusStyle?.background
    ? `#${focusStyle.background.replace(/^#/, '')}`
    : focusRow !== undefined && headers.has(focusRow)
      ? '#0b4c91'
      : '#ffffff'

  return (
    <div
      ref={wrapperRef}
      className={`report-table-wrap ${
        tableEditMode ? 'is-resizable' : ''
      } ${textEditMode ? 'is-text-editing' : ''} ${
        saving ? 'is-saving' : ''
      }`}
    >
      {tableEditMode &&
        selection &&
        selectionBounds &&
        createPortal(
          <div
            className="report-cell-format-bar"
            role="toolbar"
            aria-label="汇报单元格格式"
            onPointerDown={(event) => event.stopPropagation()}
          >
          <strong>
            第 {selectionBounds.top + 1}-{selectionBounds.bottom + 1} 行 · 第{' '}
            {selectionBounds.left + 1}-{selectionBounds.right + 1} 列
          </strong>
          {(
            [
              ['left', AlignLeft, '靠左'],
              ['center', AlignCenter, '居中'],
              ['right', AlignRight, '靠右'],
            ] as const
          ).map(([align, Icon, label]) => (
            <button
              type="button"
              key={align}
              className={focusStyle?.align === align ? 'active' : ''}
              title={label}
              disabled={saving}
              onClick={() =>
                applySelectedCellStyle({ align: align as CellHorizontalAlign })
              }
            >
              <Icon size={13} />
              <span>{label}</span>
            </button>
          ))}
          <button
            type="button"
            className={
              focusRow !== undefined && headers.has(focusRow) ? 'active' : ''
            }
            title="设置当前行为表头；表头上方自动无框线"
            disabled={saving}
            onClick={toggleSelectedHeader}
          >
            <Table2 size={13} />
            <span>
              {focusRow !== undefined && headers.has(focusRow)
                ? '取消表头'
                : '设为表头'}
            </span>
          </button>
          <ReportColorPalette
            label="所选单元格填充颜色"
            currentColor={focusFill}
            onSelect={(value) =>
              applySelectedCellStyle({
                background: value
                  ? value.replace(/^#/, '').toUpperCase()
                  : undefined,
              })
            }
          >
            <PaintBucket size={13} />
          </ReportColorPalette>
          <button
            type="button"
            className="report-cell-format-close"
            title="关闭单元格格式工具"
            onClick={() => {
              setSelection(null)
            }}
          >
            <X size={12} />
          </button>
          </div>,
          document.getElementById("report-cell-format-slot") ?? document.body,
        )}
      <table
        ref={tableRef}
        className="report-table"
        style={{
          fontSize: `${font}px`,
          tableLayout: widths ? 'fixed' : 'auto',
        }}
      >
        {widths && (
          <colgroup>
            {Array.from({ length: columns }, (_, index) => (
              <col
                key={index}
                style={{
                  width: `${(((widths[index] ?? 140) / Math.max(1, widthTotal)) * 100).toFixed(2)}%`,
                }}
              />
            ))}
          </colgroup>
        )}
        <tbody>
          {table.rows.map((row, rowIndex) => (
            <tr
              key={rowIndex}
              style={
                previewRowHeights[rowIndex] !== undefined ||
                (rowHeights?.[rowIndex] ?? 0) > 0 ||
                (table.row_heights?.[sourceRows?.[rowIndex] ?? rowIndex] ?? 0) >
                  0
                  ? {
                      height: `${
                        previewRowHeights[rowIndex] ??
                        Math.max(
                          rowHeights?.[rowIndex] ?? 0,
                          table.row_heights?.[
                            sourceRows?.[rowIndex] ?? rowIndex
                          ] ?? 0,
                        )
                      }px`,
                    }
                  : undefined
              }
            >
              {Array.from({ length: columns }, (_, column) => {
                if (covered.has(`${rowIndex}:${column}`)) return null
                const span = anchors.get(`${rowIndex}:${column}`)
                const header = headers.has(rowIndex)
                const cellStyle = effectiveReportCellStyle(
                  table,
                  variant,
                  rowIndex,
                  column,
                  header,
                )
                const cellFont = effectiveTableCellFont(cellStyle, font)
                const noBorder =
                  cellStyle.border === 'none' ||
                  rowIndex < firstHeaderRow
                const fill = cellStyle.background
                  ? `#${cellStyle.background.replace(/^#/, '')}`
                  : header
                    ? '#0b4c91'
                    : '#ffffff'
                const foreground = cellStyle.color
                  ? `#${cellStyle.color.replace(/^#/, '')}`
                  : header
                    ? '#ffffff'
                    : '#172033'
                const selected =
                  selectionBounds !== null &&
                  rowIndex >= selectionBounds.top &&
                  rowIndex <= selectionBounds.bottom &&
                  column >= selectionBounds.left &&
                  column <= selectionBounds.right
                const active =
                  selection?.focus.row === rowIndex &&
                  selection.focus.column === column
                return (
                  <td
                    key={column}
                    rowSpan={span?.rs}
                    colSpan={span?.cs}
                    data-source-row={sourceRows?.[rowIndex] ?? rowIndex}
                    data-source-table-id={sourceTableId}
                    data-column={column}
                    data-display-row={rowIndex}
                    data-display-column={column}
                    className={`${header ? 'is-header' : ''} ${
                      rowIndex < firstHeaderRow ? 'is-above-header' : ''
                    } ${selected ? 'is-cell-selected' : ''} ${
                      active ? 'is-active-cell' : ''
                    }`}
                    style={{
                      backgroundColor: fill,
                      color: foreground,
                      fontWeight: (cellStyle.bold ?? header) ? 700 : 400,
                      fontStyle: cellStyle.italic ? 'italic' : 'normal',
                      fontFamily:
                        cellStyle.font_family ?? '"Microsoft YaHei", "微软雅黑", sans-serif',
                      fontSize: `${cellFont}px`,
                      textAlign:
                        cellStyle.align ??
                        (header ? 'center' : rowIndex < firstHeaderRow ? 'right' : 'left'),
                      border: noBorder ? 'none' : undefined,
                      boxShadow: active
                        ? 'inset 0 0 0 2px #0b7fb4'
                        : selected
                          ? 'inset 0 0 0 1px rgba(23, 165, 204, 0.95)'
                          : undefined,
                    }}
                    onPointerDown={(event) =>
                      selectCellFromPointer(event, { row: rowIndex, column })
                    }
                    onPointerEnter={() =>
                      enterCellDuringSelection({ row: rowIndex, column })
                    }
                  >
                    <EditableReportText
                      value={row[column] ?? ''}
                      html={richHtmlForCell(table, rowIndex, column)}
                      enabled={
                        textEditMode &&
                        !saving &&
                        Boolean(sourcePageId && sourceTableId) &&
                        column !== autoColumn
                      }
                      rich
                      className="report-cell-content"
                      onCommit={(text, html) => {
                        if (!sourcePageId || !sourceTableId) {
                          return Promise.reject(new Error('表格来源已失效'))
                        }
                        return onCellTextChange(
                          sourcePageId,
                          sourceTableId,
                          sourceRows?.[rowIndex] ?? rowIndex,
                          column,
                          text,
                          html,
                        )
                      }}
                    />
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {tableEditMode &&
        sourcePageId &&
        sourceTableId &&
        boundaries
          .slice(1, autoColumn === undefined ? -1 : autoColumn + 1)
          .map((position, column) => (
          <button
            type="button"
            key={column}
            className={`report-column-resizer ${
              activeResize === column ? 'active' : ''
            }`}
            style={{ left: `${position}%` }}
            aria-label={`调整第 ${column + 1} 列和第 ${column + 2} 列宽度`}
            title="拖动调整相邻两列宽度"
            disabled={saving}
            onPointerDown={(event) => startColumnResize(event, column)}
          >
            {activeResize === column && resizeLabel && (
              <span>{resizeLabel}</span>
            )}
          </button>
        ))}
      {tableEditMode &&
        sourcePageId &&
        sourceTableId &&
        measuredRowBounds.slice(1).map((bottom, rowIndex) => (
          <button
            type="button"
            key={`row-${rowIndex}`}
            className={`report-row-resizer ${
              activeRowResize === rowIndex ? 'active' : ''
            }`}
            style={{
              top: `${measuredRowBounds[rowIndex]}px`,
              height: `${Math.max(
                10,
                bottom - measuredRowBounds[rowIndex],
              )}px`,
            }}
            aria-label={`调整第 ${rowIndex + 1} 行高度`}
            title="拖动调整行高"
            disabled={saving}
            onPointerDown={(event) => startRowResize(event, rowIndex)}
          >
            {activeRowResize === rowIndex && rowResizeLabel && (
              <span>{rowResizeLabel}</span>
            )}
          </button>
        ))}
    </div>
  )
}

function BrandMark({ dark = false }: { dark?: boolean }) {
  return (
    <div className={`report-brand-logo ${dark ? 'dark' : ''}`}>
      <strong>表格汇报</strong>
      <span>Table Deck</span>
    </div>
  )
}
