export type ProjectKind = 'cn' | 'overseas'
export type PageType = 'module' | 'custom' | 'divider'
export type AgendaEntry =
  | {
      id: string
      kind: 'project'
      project_id: number
    }
  | {
      id: string
      kind: 'custom'
      text: string
    }

export interface TableSpan {
  r: number
  c: number
  rs: number
  cs: number
}

export type CellHorizontalAlign = 'left' | 'center' | 'right'

export interface CellStyle {
  bold?: boolean
  italic?: boolean
  font_family?: string
  font_size?: number
  /** A user-selected size is used directly, subject to the report minimum. */
  font_size_locked?: boolean
  color?: string
  background?: string
  align?: CellHorizontalAlign
  /** Explicitly hides cell grid lines; rows above the first header do this by default. */
  border?: 'none'
}

export interface AutoScheduleColumn {
  source_column: number
  column: number
  direction: 'year_month' | 'cw'
  /** User-adjusted display width. Falls back to the source Due date column. */
  width?: number
}

export interface FlexibleTable {
  id: string
  rows: string[][]
  header_rows?: number[]
  spans?: TableSpan[]
  column_widths?: number[]
  /** Source workbook row sizes used as editor defaults; report layout auto-fits. */
  source_row_heights?: number[]
  /** User-adjusted row sizes that should be respected in the report. */
  row_heights?: number[]
  /** Sparse style map keyed by "row:column". */
  cell_styles?: Record<string, CellStyle>
  /** Sanitized inline rich text keyed by "row:column"; rows remain the plain-text source. */
  cell_html?: Record<string, string>
  /** Read-only schedule conversion column derived from the Due date column. */
  auto_schedule?: AutoScheduleColumn
}

export interface TextBlock {
  id: string
  text: string
}

export type ImageAlign = 'left' | 'center' | 'right'

export interface ImageLayout {
  /** Display width as a percentage of the report content width. */
  width: number
  align: ImageAlign
}

export interface PagePayload {
  tables?: FlexibleTable[]
  texts?: TextBlock[]
  content_order?: string[]
  /** Sparse per-asset display settings keyed by asset id. */
  image_layouts?: Record<string, ImageLayout>
  /** Original page key retained so manually paginated pages keep their table styling. */
  layout_key?: string
  /** Marks a page created by "split from here" rather than a new module page. */
  manual_continuation?: boolean
  /** User override for the report header. An empty string intentionally hides it. */
  report_header_label?: string
  /** Editable fixed note rendered after the final Summary table. */
  summary_note?: string
  /** Optional table style override: schedule / supplier / scoring / summary. */
  table_variant?: TableVariantName
}

export type TableVariantName = 'default' | 'schedule' | 'supplier' | 'scoring' | 'summary'

export interface Asset {
  id: number
  filename: string | null
  mime: string
  size_bytes: number
  sort_order: number
  url: string | null
}

export interface Page {
  id: number
  project_id: number
  key: string
  title: string
  page_type: PageType
  sort_order: number
  visible: boolean
  payload: PagePayload
  version: number
  assets: Asset[]
}

export interface PageSplitResult {
  source: Page
  continuation: Page
}

export interface Project {
  id: number
  meeting_id: number
  name: string
  kind: ProjectKind
  sort_order: number
  note: string | null
}

export interface MeetingSummary {
  id: number
  name: string
  meeting_date: string | null
  country: string | null
  status: string
  project_count: number
}

export interface Meeting extends MeetingSummary {
  note: string | null
  created_at: string
  updated_at: string
  agenda: (AgendaEntry | string)[]
  projects: Project[]
}

