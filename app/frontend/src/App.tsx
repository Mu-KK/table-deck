import {
  CalendarPlus,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Edit3,
  FolderPlus,
  GripVertical,
  History,
  Layers3,
  List,
  Loader2,
  Plus,
  Presentation,
  Settings2,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { api } from './api'
import { AgendaEditor, type AgendaEditorHandle } from './components/AgendaEditor'
import { PageEditor, type PageEditorHandle } from './components/PageEditor'
import { PageTypeIcon } from './components/PageTypeIcon'
import { projectKindForMeeting, reportCopy } from './lib/localization'
import { ReportView } from './report/ReportView'
import type {
  Meeting,
  MeetingSummary,
  Page,
  PagePayload,
  PageType,
  Project,
} from './types'

function monthLabel(month: string) {
  return `${Number(month)}月`
}

function groupMeetings(meetings: MeetingSummary[]) {
  const years = new Map<string, Map<string, MeetingSummary[]>>()
  for (const meeting of meetings) {
    const [year, month] = meeting.meeting_date?.split('-') ?? ['未归档', '00']
    if (!years.has(year)) years.set(year, new Map())
    const months = years.get(year)!
    if (!months.has(month)) months.set(month, [])
    months.get(month)!.push(meeting)
  }
  return Array.from(years.entries()).map(([year, monthMap]) => ({
    year,
    months: Array.from(monthMap.entries()).map(([month, items]) => ({ month, items })),
  }))
}

function Modal({
  title,
  children,
  onClose,
}: {
  title: string
  children: React.ReactNode
  onClose: () => void
}) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        {children}
      </section>
    </div>
  )
}

function MeetingForm({
  meeting,
  onClose,
  onSaved,
  onDeleted,
}: {
  meeting?: Meeting | null
  onClose: () => void
  onSaved: (meeting: Meeting) => void
  onDeleted: (id: number) => void | Promise<void>
}) {
  const [name, setName] = useState(meeting?.name ?? '')
  const [date, setDate] = useState(meeting?.meeting_date ?? new Date().toISOString().slice(0, 10))
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      setError('请填写汇报名称')
      return
    }
    setBusy(true)
    setError('')
    try {
      const saved = meeting
        ? await api.updateMeeting(meeting.id, {
            name: name.trim(),
            meeting_date: date || null,
            country: null,
          })
        : await api.createMeeting({
            name: name.trim(),
            meeting_date: date || null,
            country: null,
          })
      onSaved(saved)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  const removeMeeting = async () => {
    if (!meeting || deleting) return
    const confirmed = window.confirm(
      `确定删除汇报“${meeting.name}”吗？\n\n` +
        `汇报下的 ${meeting.projects.length} 个章节、所有页面和截图都会被永久删除，此操作无法撤销。`,
    )
    if (!confirmed) return
    setDeleting(true)
    setError('')
    try {
      await api.deleteMeeting(meeting.id)
      await onDeleted(meeting.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '删除汇报失败')
      setDeleting(false)
    }
  }

  return (
    <form className="form-stack" onSubmit={(event) => void submit(event)}>
      <label>
        <span>汇报名称</span>
        <input value={name} onChange={(event) => setName(event.target.value)} autoFocus />
      </label>
      <label>
        <span>汇报日期</span>
        <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
      </label>
      {error && <p className="form-error">{error}</p>}
      <footer className="modal-footer">
        {meeting && (
          <button
            type="button"
            className="button danger modal-delete"
            disabled={busy || deleting}
            onClick={() => void removeMeeting()}
          >
            {deleting ? <Loader2 className="spin" size={14} /> : <Trash2 size={14} />}
            删除汇报
          </button>
        )}
        <button type="button" className="button secondary" onClick={onClose}>
          取消
        </button>
        <button type="submit" className="button primary" disabled={busy || deleting}>
          {busy && <Loader2 className="spin" size={15} />}
          {meeting ? '保存修改' : '新建汇报'}
        </button>
      </footer>
    </form>
  )
}

function ProjectForm({
  meetingId,
  meetingCountry,
  project,
  onClose,
  onSaved,
  onDeleted,
}: {
  meetingId: number
  meetingCountry: string | null
  project?: Project | null
  onClose: () => void
  onSaved: (project: Project) => void
  onDeleted: (id: number) => void | Promise<void>
}) {
  const [name, setName] = useState(project?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      setError('请填写章节名称')
      return
    }
    setBusy(true)
    setError('')
    try {
      const kind = projectKindForMeeting(meetingCountry)
      const saved = project
        ? await api.updateProject(project.id, { name: name.trim(), kind })
        : await api.createProject(meetingId, { name: name.trim(), kind })
      onSaved(saved)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  const removeProject = async () => {
    if (!project || deleting) return
    const confirmed = window.confirm(
      `确定删除章节“${project.name}”吗？\n\n` +
        '该章节下的所有页面和截图都会被永久删除，此操作无法撤销。',
    )
    if (!confirmed) return
    setDeleting(true)
    setError('')
    try {
      await api.deleteProject(project.id)
      await onDeleted(project.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '删除章节失败')
      setDeleting(false)
    }
  }

  return (
    <form className="form-stack" onSubmit={(event) => void submit(event)}>
      <label>
        <span>章节名称</span>
        <input value={name} onChange={(event) => setName(event.target.value)} autoFocus />
      </label>
      <p className="form-note">
        章节语言随汇报国家自动决定：
        {projectKindForMeeting(meetingCountry) === 'cn' ? '中文' : 'English'}
      </p>
      {error && <p className="form-error">{error}</p>}
      <footer className="modal-footer">
        {project && (
          <button
            type="button"
            className="button danger modal-delete"
            disabled={busy || deleting}
            onClick={() => void removeProject()}
          >
            {deleting ? <Loader2 className="spin" size={14} /> : <Trash2 size={14} />}
            删除章节
          </button>
        )}
        <button type="button" className="button secondary" onClick={onClose}>
          取消
        </button>
        <button type="submit" className="button primary" disabled={busy || deleting}>
          {busy && <Loader2 className="spin" size={15} />}
          {project ? '保存修改' : '新建章节'}
        </button>
      </footer>
    </form>
  )
}

export default function App() {
  const [meetings, setMeetings] = useState<MeetingSummary[]>([])
  const [meeting, setMeeting] = useState<Meeting | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [pages, setPages] = useState<Page[]>([])
  const [activePageId, setActivePageId] = useState<number | null>(null)
  const [appView, setAppView] = useState<'landing' | 'history' | 'workspace'>('landing')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [meetingDialog, setMeetingDialog] = useState<'create' | 'edit' | null>(null)
  const [projectDialog, setProjectDialog] = useState<'create' | 'edit' | null>(null)
  const [pageManagerOpen, setPageManagerOpen] = useState(false)
  const [agendaEditing, setAgendaEditing] = useState(false)
  const [newPageTitle, setNewPageTitle] = useState('')
  const [newPageType, setNewPageType] = useState<PageType>('custom')
  const [closedYears, setClosedYears] = useState<Set<string>>(new Set())
  const [draggedPageId, setDraggedPageId] = useState<number | null>(null)
  const [pageDropHint, setPageDropHint] = useState<{
    id: number
    axis: 'x' | 'y'
    after: boolean
  } | null>(null)
  const [viewMode, setViewMode] = useState<'edit' | 'report'>('edit')
  const [reportLoading, setReportLoading] = useState(false)
  const [reportPages, setReportPages] = useState<Record<number, Page[]>>({})
  const reportPagesRef = useRef<Record<number, Page[]>>({})
  const pageEditorRef = useRef<PageEditorHandle>(null)
  const agendaEditorRef = useRef<AgendaEditorHandle>(null)

  const grouped = useMemo(() => groupMeetings(meetings), [meetings])
  const visiblePages = pages.filter((page) => page.visible)
  const activePage = pages.find((page) => page.id === activePageId) ?? visiblePages[0] ?? null

  const showToast = (message: string) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 2400)
  }

  const saveCurrentPage = async () => {
    if (agendaEditing) return agendaEditorRef.current?.saveIfDirty() ?? true
    return pageEditorRef.current?.saveIfDirty() ?? true
  }

  const openHistory = async () => {
    if (!(await saveCurrentPage())) return
    setAppView('history')
  }

  const loadMeetings = async () => {
    const items = await api.meetings()
    setMeetings(items)
    return items
  }

  const selectMeeting = async (id: number): Promise<Meeting | null> => {
    if (!(await saveCurrentPage())) return null
    setLoading(true)
    setError('')
    try {
      const current = await api.meeting(id)
      setMeeting(current)
      setAgendaEditing(false)
      setProject(current.projects[0] ?? null)
      if (current.projects[0]) {
        await selectProject(current.projects[0].id)
      } else {
        setPages([])
        setActivePageId(null)
      }
      setAppView('workspace')
      return current
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '汇报加载失败')
      return null
    } finally {
      setLoading(false)
    }
  }

  const selectProject = async (id: number) => {
    const next = meeting?.projects.find((item) => item.id === id)
    if (next) setProject(next)
    setLoading(true)
    setError('')
    try {
      const items = await api.pages(id)
      setPages(items)
      setActivePageId((current) => {
        if (items.some((page) => page.id === current)) return current
        return items.find((page) => page.visible)?.id ?? null
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '章节加载失败')
    } finally {
      setLoading(false)
    }
  }

  const switchProject = async (id: number) => {
    if (project?.id === id && !agendaEditing) return
    if (!(await saveCurrentPage())) return
    setAgendaEditing(false)
    await selectProject(id)
  }

  useEffect(() => {
    const bootstrap = async () => {
      setLoading(true)
      try {
        await loadMeetings()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '应用初始化失败')
      } finally {
        setLoading(false)
      }
    }
    void bootstrap()
    // Initial load only. Selection changes use their own handlers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onMeetingSaved = async (saved: Meeting) => {
    setMeeting(saved)
    setAgendaEditing(false)
    setMeetingDialog(null)
    setAppView('workspace')
    await loadMeetings()
    if (!saved.projects.length) {
      setProject(null)
      setPages([])
      setActivePageId(null)
    } else {
      const nextProject =
        saved.projects.find((item) => item.id === project?.id) ?? saved.projects[0]
      await selectProject(nextProject.id)
    }
    showToast('汇报已保存')
  }

  const onMeetingDeleted = async (deletedId: number) => {
    setMeetingDialog(null)
    setViewMode('edit')
    if (meeting?.id === deletedId) {
      setMeeting(null)
      setProject(null)
      setPages([])
      setActivePageId(null)
      setPageManagerOpen(false)
      setAgendaEditing(false)
      setReportPages({})
    }
    try {
      await loadMeetings()
      setAppView('history')
      showToast('汇报已删除')
    } catch (cause) {
      setAppView('history')
      setError(cause instanceof Error ? cause.message : '汇报已删除，但历史列表刷新失败')
    }
  }

  const editMeetingFromHistory = async (id: number) => {
    const selected = meeting?.id === id ? meeting : await selectMeeting(id)
    if (selected) setMeetingDialog('edit')
  }

  const onProjectSaved = async (saved: Project) => {
    if (!meeting) return
    const nextMeeting = await api.meeting(meeting.id)
    setMeeting(nextMeeting)
    setAgendaEditing(false)
    setProject(saved)
    setProjectDialog(null)
    await selectProject(saved.id)
    showToast('章节已保存')
  }

  const onProjectDeleted = async (deletedId: number) => {
    if (!meeting) return
    const currentIndex = meeting.projects.findIndex((item) => item.id === deletedId)
    setProjectDialog(null)
    setAgendaEditing(false)
    setViewMode('edit')
    setReportPages({})
    try {
      const refreshed = await api.meeting(meeting.id)
      setMeeting(refreshed)
      await loadMeetings()
      const nextProject =
        refreshed.projects[
          Math.min(Math.max(currentIndex, 0), refreshed.projects.length - 1)
        ] ?? null
      setProject(nextProject)
      if (nextProject) {
        await selectProject(nextProject.id)
      } else {
        setPages([])
        setActivePageId(null)
      }
      showToast('章节已删除')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '章节已删除，但汇报刷新失败')
    }
  }

  const enterReport = async () => {
    if (!meeting) return
    if (!(await saveCurrentPage())) return
    setReportLoading(true)
    setError('')
    try {
      const entries = await Promise.all(
        meeting.projects.map(async (item) => [item.id, await api.pages(item.id)] as const),
      )
      const nextReportPages = Object.fromEntries(entries)
      reportPagesRef.current = nextReportPages
      setReportPages(nextReportPages)
      setViewMode('report')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '汇报模式加载失败')
    } finally {
      setReportLoading(false)
    }
  }

  const updateReportPage = async (
    pageId: number,
    patch: { title?: string; payload?: PagePayload },
  ) => {
    const reportPage = Object.values(reportPagesRef.current)
      .flat()
      .find((page) => page.id === pageId)
    if (!reportPage) throw new Error('汇报页面已失效，请重新进入汇报模式')
    const saved = await api.updatePage(pageId, {
      title: patch.title ?? reportPage.title,
      payload: patch.payload ?? reportPage.payload,
      version: reportPage.version,
    })
    const nextReportPages = Object.fromEntries(
      Object.entries(reportPagesRef.current).map(([projectId, pages]) => [
        Number(projectId),
        pages.map((page) => (page.id === saved.id ? saved : page)),
      ]),
    )
    reportPagesRef.current = nextReportPages
    setReportPages(nextReportPages)
    setPages((current) =>
      current.map((page) => (page.id === saved.id ? saved : page)),
    )
    return saved
  }

  const reorderReportPages = async (projectId: number, pageIds: number[]) => {
    const current = reportPagesRef.current[projectId] ?? []
    const byId = new Map(current.map((page) => [page.id, page]))
    const requestedIds = new Set(pageIds)
    if (
      !pageIds.length ||
      pageIds.some((id) => !byId.has(id)) ||
      requestedIds.size !== pageIds.length
    ) {
      throw new Error('汇报页面顺序已失效，请重新进入汇报模式')
    }
    let requestedIndex = 0
    const merged = [...current]
      .sort((left, right) => left.sort_order - right.sort_order || left.id - right.id)
      .map((page) =>
        requestedIds.has(page.id)
          ? byId.get(pageIds[requestedIndex++])!
          : page,
      )
    const updated = await api.reorderPages(
      projectId,
      merged.map((page, index) => ({
        id: page.id,
        sort_order: index,
        visible: page.visible,
      })),
    )
    const sorted = [...updated].sort(
      (left, right) => left.sort_order - right.sort_order || left.id - right.id,
    )
    const nextReportPages = {
      ...reportPagesRef.current,
      [projectId]: sorted,
    }
    reportPagesRef.current = nextReportPages
    setReportPages(nextReportPages)
    if (project?.id === projectId) setPages(sorted)
    return sorted
  }

  const onPageSaved = (saved: Page) => {
    setPages((current) => current.map((page) => (page.id === saved.id ? saved : page)))
    showToast('页面已保存')
  }

  const onAgendaSaved = (saved: Meeting) => {
    setMeeting(saved)
    showToast('汇报议程已保存')
  }

  const onPageSplit = (source: Page, continuation: Page) => {
    setPages((current) => {
      const next = current
        .filter((page) => page.id !== continuation.id)
        .map((page) => (page.id === source.id ? source : page))
      next.push(continuation)
      return next.sort((left, right) => left.sort_order - right.sort_order || left.id - right.id)
    })
    setActivePageId(continuation.id)
    showToast('已手动分页，续页沿用当前标题')
  }

  const reorder = async (from: number, to: number) => {
    if (!project || from === to || to < 0 || to >= pages.length) return
    const previous = pages
    const next = [...previous]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setPages(next)
    try {
      const updated = await api.reorderPages(
        project.id,
        next.map((page, index) => ({ id: page.id, sort_order: index, visible: page.visible })),
      )
      setPages(updated)
    } catch (cause) {
      setPages(previous)
      setError(cause instanceof Error ? cause.message : '页面顺序保存失败')
    }
  }

  const movePageByDrop = (draggedId: number, targetId: number, after: boolean) => {
    const from = pages.findIndex((page) => page.id === draggedId)
    const target = pages.findIndex((page) => page.id === targetId)
    if (from < 0 || target < 0 || from === target) return
    let insertion = target + (after ? 1 : 0)
    if (from < insertion) insertion -= 1
    void reorder(from, Math.max(0, Math.min(pages.length - 1, insertion)))
  }

  const startPageDrag = (event: React.DragEvent, page: Page) => {
    setDraggedPageId(page.id)
    setPageDropHint(null)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-deck-page', String(page.id))
  }

  const updatePageDropHint = (
    event: React.DragEvent<HTMLElement>,
    targetId: number,
    axis: 'x' | 'y',
  ) => {
    if (draggedPageId === null || draggedPageId === targetId) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    const rect = event.currentTarget.getBoundingClientRect()
    const after =
      axis === 'x'
        ? event.clientX > rect.left + rect.width / 2
        : event.clientY > rect.top + rect.height / 2
    setPageDropHint({ id: targetId, axis, after })
  }

  const finishPageDrag = () => {
    setDraggedPageId(null)
    setPageDropHint(null)
  }

  const dropPage = (
    event: React.DragEvent<HTMLElement>,
    targetId: number,
    axis: 'x' | 'y',
  ) => {
    event.preventDefault()
    event.stopPropagation()
    const draggedId = draggedPageId
    const after =
      pageDropHint?.id === targetId && pageDropHint.axis === axis
        ? pageDropHint.after
        : false
    finishPageDrag()
    if (draggedId !== null) movePageByDrop(draggedId, targetId, after)
  }

  const switchPage = async (id: number) => {
    if (!agendaEditing && activePage?.id === id) return
    if (!(await saveCurrentPage())) return
    setAgendaEditing(false)
    setActivePageId(id)
  }

  const openAgenda = async () => {
    if (agendaEditing) return
    if (!(await saveCurrentPage())) return
    setPageManagerOpen(false)
    setAgendaEditing(true)
  }

  const togglePage = async (page: Page) => {
    const willSwitchPage = !page.visible || activePageId === page.id || agendaEditing
    if (willSwitchPage && !(await saveCurrentPage())) return
    try {
      const updated = await api.updatePage(page.id, { visible: !page.visible })
      setPages((current) => current.map((item) => (item.id === updated.id ? updated : item)))
      if (updated.visible) setActivePageId(updated.id)
      else if (activePageId === updated.id) {
        setActivePageId(pages.find((item) => item.visible && item.id !== updated.id)?.id ?? null)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '页面状态更新失败')
    }
  }

  const addPage = async () => {
    if (!project || !newPageTitle.trim()) return
    if (!(await saveCurrentPage())) return
    try {
      const created = await api.createPage(project.id, {
        title: newPageTitle.trim(),
        page_type: newPageType === 'divider' ? 'divider' : 'custom',
      })
      setPages((current) => [...current, created])
      setActivePageId(created.id)
      setAgendaEditing(false)
      setNewPageTitle('')
      showToast('页面已创建')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '页面创建失败')
    }
  }

  const deletePage = async (page: Page) => {
    try {
      await api.deletePage(page.id)
      setPages((current) => current.filter((item) => item.id !== page.id))
      if (activePageId === page.id) setActivePageId(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '页面删除失败')
    }
  }

  if (appView === 'landing') {
    return (
      <div className="landing-shell">
        <header className="landing-header">
          <div className="brand">
            <div className="brand-mark">S</div>
            <div>
              <strong>表格汇报 Web</strong>
              <span>Meeting workspace</span>
            </div>
          </div>
          <span className="landing-version">V0.1</span>
        </header>

        <main className="landing-main">
          <div className="landing-intro">
            <span className="eyebrow">TABLE DECK</span>
            <h1>从汇报开始，继续整理章节材料。</h1>
            <p>新建一份汇报，或进入按年、月归档的历史汇报 汇报。</p>
          </div>

          <div className="landing-actions">
            <button
              type="button"
              className="landing-card landing-card-primary"
              onClick={() => setMeetingDialog('create')}
            >
              <span className="landing-card-icon">
                <CalendarPlus size={25} />
              </span>
              <strong>新增汇报</strong>
              <small>填写汇报名称和日期，立即开始粘贴表格。</small>
              <span className="landing-card-link">新建汇报</span>
            </button>
            <button
              type="button"
              className="landing-card"
              onClick={() => void openHistory()}
            >
              <span className="landing-card-icon">
                <History size={25} />
              </span>
              <strong>历史汇报</strong>
              <small>
                {meetings.length
                  ? `已有 ${meetings.length} 份汇报，按年份和月份整理。`
                  : '还没有历史汇报，进入后可以先新建一份。'}
              </small>
              <span className="landing-card-link">查看历史汇报</span>
            </button>
          </div>
        </main>

        {error && (
          <div className="error-banner landing-error">
            <span>{error}</span>
            <button type="button" onClick={() => setError('')}>
              <X size={15} />
            </button>
          </div>
        )}
        {loading && (
          <div className="loading-chip">
            <Loader2 className="spin" size={15} /> 加载中
          </div>
        )}
        {meetingDialog && (
          <Modal
            title={meetingDialog === 'edit' ? '编辑汇报' : '新建汇报'}
            onClose={() => setMeetingDialog(null)}
          >
            <MeetingForm
              meeting={meetingDialog === 'edit' ? meeting : null}
              onClose={() => setMeetingDialog(null)}
              onSaved={(saved) => void onMeetingSaved(saved)}
              onDeleted={(id) => void onMeetingDeleted(id)}
            />
          </Modal>
        )}
      </div>
    )
  }

  if (viewMode === 'report' && meeting) {
    return (
      <ReportView
        meeting={meeting}
        pagesByProject={reportPages}
        onPageChange={updateReportPage}
        onReorderPages={reorderReportPages}
        onExit={() => setViewMode('edit')}
      />
    )
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">S</div>
          <div>
            <strong>表格汇报 Web</strong>
            <span>Meeting workspace</span>
          </div>
        </div>
        <button type="button" className="new-meeting" onClick={() => setMeetingDialog('create')}>
          <Plus size={16} /> 新增汇报
        </button>
        <button
          type="button"
          className={`sidebar-archive ${appView === 'history' ? 'active' : ''}`}
          onClick={() => void openHistory()}
        >
          <History size={14} /> 历史汇报
        </button>
        <div className="sidebar-label">
          <History size={14} /> 历史汇报
          <span>{meetings.length}</span>
        </div>
        <nav className="meeting-tree">
          {grouped.map((group) => {
            const collapsed = closedYears.has(group.year)
            return (
              <section key={group.year}>
                <button
                  type="button"
                  className="year-row"
                  onClick={() =>
                    setClosedYears((current) => {
                      const next = new Set(current)
                      if (next.has(group.year)) next.delete(group.year)
                      else next.add(group.year)
                      return next
                    })
                  }
                >
                  {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  {group.year}
                </button>
                {!collapsed &&
                  group.months.map((month) => (
                    <div className="month-group" key={month.month}>
                      <div className="month-label">{monthLabel(month.month)}</div>
                      {month.items.map((item) => (
                        <button
                          type="button"
                          key={item.id}
                          className={`meeting-row ${meeting?.id === item.id ? 'active' : ''}`}
                          onClick={() => void selectMeeting(item.id)}
                          onDoubleClick={(event) => {
                            event.stopPropagation()
                            void editMeetingFromHistory(item.id)
                          }}
                          title="单击打开汇报，双击编辑汇报"
                        >
                          <CalendarDays size={14} />
                          <span>
                            <strong>{item.name}</strong>
                            <small>
                              {item.meeting_date ?? '未设置日期'} ·{' '}
                              {item.country ?? '未指定国家'} · {item.project_count} 个章节
                            </small>
                          </span>
                        </button>
                      ))}
                    </div>
                  ))}
              </section>
            )
          })}
          {!meetings.length && (
            <p className="sidebar-empty">
              {meetings.length ? '当前国家筛选下没有汇报。' : '还没有汇报。先新增一份汇报。'}
            </p>
          )}
        </nav>
      </aside>

      <main
        className="main"
      >
        {error && (
          <div className="error-banner">
            <span>{error}</span>
            <button type="button" onClick={() => setError('')}>
              <X size={15} />
            </button>
          </div>
        )}

        {appView === 'history' ? (
          <section className="history-page">
            <header className="history-header">
              <div>
                <span className="eyebrow">TABLE DECK / ARCHIVE</span>
                <h1>历史汇报</h1>
                <p>汇报按年份和月份归档，可按国家筛选后继续编辑。</p>
              </div>
              <button
                type="button"
                className="button primary"
                onClick={() => setMeetingDialog('create')}
              >
                <Plus size={15} /> 新增汇报
              </button>
            </header>

            <div className="history-toolbar">
              <span className="history-count">共 {meetings.length} 份汇报</span>
            </div>

            {grouped.length ? (
              <div className="history-groups">
                {grouped.map((group) => (
                  <section className="history-year" key={group.year}>
                    <h2>{group.year}</h2>
                    {group.months.map((month) => (
                      <div className="history-month" key={month.month}>
                        <h3>{monthLabel(month.month)}</h3>
                        <div className="history-meeting-list">
                          {month.items.map((item) => (
                            <button
                              type="button"
                              key={item.id}
                              className="history-meeting-card"
                              onClick={() => void selectMeeting(item.id)}
                            >
                              <span className="history-meeting-main">
                                <strong>{item.name}</strong>
                                <small>
                                  {item.meeting_date ?? '未设置日期'} · {item.project_count}{' '}
                                  个章节
                                </small>
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </section>
                ))}
              </div>
            ) : (
              <div className="history-empty">
                <History size={34} />
                <h2>还没有历史汇报</h2>
                <p>新建第一份汇报后，会在这里按年份和月份归档。</p>
                <button
                  type="button"
                  className="button primary"
                  onClick={() => setMeetingDialog('create')}
                >
                  <Plus size={15} /> 新增汇报
                </button>
              </div>
            )}
          </section>
        ) : !meeting ? (
          <section className="welcome">
            <div className="welcome-shape" />
            <span className="eyebrow">FRAMEWORK / V0.1</span>
            <h1>把多表格汇报整理成可编辑、可归档的网页。</h1>
            <p>
              当前骨架已包含汇报归档、章节、页面、Ctrl+V 表格与截图。Excel 导入与汇报排版将作为独立模块接入。
            </p>
            <button type="button" className="button primary large" onClick={() => setMeetingDialog('create')}>
              <Plus size={16} /> 新建第一份汇报
            </button>
          </section>
        ) : (
          <>
            <header className="workspace-header">
              <div className="meeting-heading">
                <span className="eyebrow">MEETING</span>
                <h1>
                  <button
                    type="button"
                    className="meeting-inline-edit"
                    title="编辑 表格汇报 Web 名称"
                    onClick={() => setMeetingDialog('edit')}
                  >
                    {meeting.name}
                    <Edit3 size={14} />
                  </button>
                </h1>
                <p>
                  <button
                    type="button"
                    className="meeting-date-edit"
                    title="编辑汇报日期"
                    onClick={() => setMeetingDialog('edit')}
                  >
                    <CalendarDays size={13} />
                    {meeting.meeting_date ?? '未设置日期'}
                  </button>

                </p>
              </div>
              <div className="header-actions">
                <button
                  type="button"
                  className="button primary report-enter"
                  disabled={reportLoading || !meeting.projects.length}
                  onClick={() => void enterReport()}
                >
                  {reportLoading ? (
                    <Loader2 className="spin" size={14} />
                  ) : (
                    <Presentation size={14} />
                  )}
                  汇报模式
                </button>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setMeetingDialog('edit')}
                >
                  <Edit3 size={14} /> 编辑汇报
                </button>
              </div>
            </header>

            <section className="project-strip">
              <div className="project-tabs">
                {meeting.projects.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    className={`project-tab ${project?.id === item.id ? 'active' : ''}`}
                    onClick={() => void switchProject(item.id)}
                    onDoubleClick={(event) => {
                      event.stopPropagation()
                      setProjectDialog('edit')
                    }}
                    title="单击切换章节，双击编辑章节"
                  >
                    {item.name}
                  </button>
                ))}
                <button
                  type="button"
                  className="project-add"
                  onClick={() => setProjectDialog('create')}
                >
                  <FolderPlus size={14} /> 新章节
                </button>
              </div>
              {project && (
                <button
                  type="button"
                  className="text-button"
                  title="编辑当前章节名称"
                  onClick={() => setProjectDialog('edit')}
                >
                  <Edit3 size={13} /> 编辑章节
                </button>
              )}
            </section>

            {!project ? (
              <section className="empty-project">
                <Layers3 size={32} />
                <h2>这份汇报还没有章节</h2>
                <p>一个章节对应 Excel 的一个 sheet，可包含多个汇报页面。</p>
                <button type="button" className="button primary" onClick={() => setProjectDialog('create')}>
                  <FolderPlus size={15} /> 新建章节
                </button>
              </section>
            ) : (
              <>
                <nav className="page-tabs">
                  <button
                    type="button"
                    className={`page-tab agenda-page-tab ${
                      agendaEditing ? 'active' : ''
                    }`}
                    title="编辑汇报议程"
                    onClick={() => void openAgenda()}
                  >
                    <List size={13} />
                    {reportCopy(meeting.country, meeting.projects.length, 0).agenda}
                  </button>
                  {visiblePages.map((page) => {
                    const dropHint =
                      pageDropHint?.id === page.id && pageDropHint.axis === 'x'
                        ? pageDropHint.after
                          ? 'drop-after'
                          : 'drop-before'
                        : ''
                    return (
                      <button
                        type="button"
                        key={page.id}
                        draggable
                        className={`page-tab ${
                          activePage?.id === page.id ? 'active' : ''
                        } ${draggedPageId === page.id ? 'dragging' : ''} ${dropHint}`}
                        title="拖动调整页面顺序"
                        onClick={() => void switchPage(page.id)}
                        onDragStart={(event) => startPageDrag(event, page)}
                        onDragOver={(event) => updatePageDropHint(event, page.id, 'x')}
                        onDrop={(event) => dropPage(event, page.id, 'x')}
                        onDragEnd={finishPageDrag}
                      >
                        <GripVertical className="page-drag-grip" size={12} />
                        <PageTypeIcon page={page} label={page.title} size={12} />
                        {page.title}
                        {page.payload.manual_continuation && (
                          <span className="page-type-badge continuation-badge">续页</span>
                        )}
                        {page.page_type === 'divider' && (
                          <span className="page-type-badge">分隔</span>
                        )}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    className="page-settings-button"
                    onClick={() => setPageManagerOpen((current) => !current)}
                  >
                    <Settings2 size={14} /> 页面设置
                  </button>
                </nav>

                <div className="workspace-body">
                  {agendaEditing ? (
                    <AgendaEditor
                      ref={agendaEditorRef}
                      meeting={meeting}
                      onSaved={onAgendaSaved}
                      onClose={() => setAgendaEditing(false)}
                      onError={setError}
                    />
                  ) : activePage ? (
                    <PageEditor
                      ref={pageEditorRef}
                      key={`${activePage.id}-${activePage.version}`}
                      page={activePage}
                      projectName={project.name}
                      meetingCountry={meeting.country}
                      onSaved={onPageSaved}
                      onPageSplit={onPageSplit}
                      onError={setError}
                    />
                  ) : (
                    <section className="empty-page">
                      <p>当前没有可见页面。打开页面设置恢复或新增页面。</p>
                    </section>
                  )}

                  {pageManagerOpen && (
                    <aside className="page-manager">
                      <header>
                        <div>
                          <span className="eyebrow">PAGES</span>
                          <h3>页面设置</h3>
                        </div>
                        <button
                          type="button"
                          className="icon-button"
                          onClick={() => setPageManagerOpen(false)}
                        >
                          <X size={16} />
                        </button>
                      </header>
                      <p className="page-manager-hint">
                        <GripVertical size={12} />
                        拖动任意页面行调整顺序
                      </p>
                      <div className="new-page-form">
                        <input
                          value={newPageTitle}
                          onChange={(event) => setNewPageTitle(event.target.value)}
                          placeholder="新页面标题"
                        />
                        <select
                          value={newPageType}
                          onChange={(event) => setNewPageType(event.target.value as PageType)}
                        >
                          <option value="custom">内容页</option>
                          <option value="divider">分隔页</option>
                        </select>
                        <button type="button" className="button primary" onClick={() => void addPage()}>
                          <Plus size={14} /> 添加
                        </button>
                      </div>
                      <div className="page-manager-list">
                        {pages.map((page, index) => {
                          const dropHint =
                            pageDropHint?.id === page.id && pageDropHint.axis === 'y'
                              ? pageDropHint.after
                                ? 'drop-after'
                                : 'drop-before'
                              : ''
                          return (
                          <div
                            className={`managed-page ${
                              draggedPageId === page.id ? 'dragging' : ''
                            } ${dropHint}`}
                            key={page.id}
                            draggable
                            title="拖动调整页面顺序"
                            onDragStart={(event) => startPageDrag(event, page)}
                            onDragOver={(event) => updatePageDropHint(event, page.id, 'y')}
                            onDrop={(event) => dropPage(event, page.id, 'y')}
                            onDragEnd={finishPageDrag}
                          >
                            <GripVertical className="managed-page-grip" size={14} />
                            <button
                              type="button"
                              className="managed-page-name"
                              onClick={() => void switchPage(page.id)}
                            >
                              <span>{page.visible ? '显示' : '隐藏'}</span>
                              {page.title}
                              {page.payload.manual_continuation && <em>续页</em>}
                            </button>
                            <div>
                              <button type="button" disabled={index === 0} onClick={() => void reorder(index, index - 1)}>
                                ↑
                              </button>
                              <button
                                type="button"
                                disabled={index === pages.length - 1}
                                onClick={() => void reorder(index, index + 1)}
                              >
                                ↓
                              </button>
                              <button type="button" onClick={() => void togglePage(page)}>
                                {page.visible ? '隐藏' : '显示'}
                              </button>
                              {page.page_type === 'custom' && (
                                <button
                                  type="button"
                                  className="danger"
                                  onClick={() => void deletePage(page)}
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          </div>
                          )
                        })}
                      </div>
                    </aside>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {loading && (
          <div className="loading-chip">
            <Loader2 className="spin" size={15} /> 加载中
          </div>
        )}
        {toast && <div className="toast">{toast}</div>}
      </main>

      {meetingDialog && (
        <Modal
          title={meetingDialog === 'edit' ? '编辑汇报' : '新建汇报'}
          onClose={() => setMeetingDialog(null)}
        >
          <MeetingForm
            meeting={meetingDialog === 'edit' ? meeting : null}
            onClose={() => setMeetingDialog(null)}
            onSaved={(saved) => void onMeetingSaved(saved)}
            onDeleted={(id) => void onMeetingDeleted(id)}
          />
        </Modal>
      )}
      {projectDialog && meeting && (
        <Modal
          title={projectDialog === 'edit' ? '编辑章节' : '新建章节'}
          onClose={() => setProjectDialog(null)}
        >
          <ProjectForm
            meetingId={meeting.id}
            meetingCountry={meeting.country}
            project={projectDialog === 'edit' ? project : null}
            onClose={() => setProjectDialog(null)}
            onSaved={(saved) => void onProjectSaved(saved)}
            onDeleted={(id) => void onProjectDeleted(id)}
          />
        </Modal>
      )}
    </div>
  )
}
