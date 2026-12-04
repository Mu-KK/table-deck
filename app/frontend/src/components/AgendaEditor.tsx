import {
  GripVertical,
  List,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react'
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'

import { api } from '../api'
import {
  agendaItemsForMeeting,
  agendaProjectNumbers,
  reportCopy,
} from '../lib/localization'
import type { AgendaEntry, Meeting } from '../types'

interface Props {
  meeting: Meeting
  onSaved: (meeting: Meeting) => void
  onClose: () => void
  onError: (message: string) => void
}

export interface AgendaEditorHandle {
  saveIfDirty: () => Promise<boolean>
}

function customId() {
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export const AgendaEditor = forwardRef<AgendaEditorHandle, Props>(
  function AgendaEditor({ meeting, onSaved, onClose, onError }, ref) {
    const [items, setItems] = useState<AgendaEntry[]>(() =>
      agendaItemsForMeeting(meeting),
    )
    const [busy, setBusy] = useState(false)
    const [dirty, setDirty] = useState(false)
    const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
      'idle',
    )
    const [draggedId, setDraggedId] = useState<string | null>(null)
    const [dropHint, setDropHint] = useState<{
      id: string
      after: boolean
    } | null>(null)
    const itemsRef = useRef(items)
    const dirtyRef = useRef(false)
    const revisionRef = useRef(0)
    const savedRevisionRef = useRef(0)
    const savePromiseRef = useRef<Promise<boolean> | null>(null)
    const saveTimerRef = useRef<number | null>(null)
    const meetingIdRef = useRef(meeting.id)
    const copy = reportCopy(meeting.country, meeting.projects.length, 0)
    const projectNumbers = agendaProjectNumbers(items)

    useEffect(() => {
      if (meetingIdRef.current === meeting.id) return
      meetingIdRef.current = meeting.id
      const next = agendaItemsForMeeting(meeting)
      setItems(next)
      itemsRef.current = next
      dirtyRef.current = false
      setDirty(false)
      setSaveState('idle')
    }, [meeting])

    useEffect(
      () => () => {
        if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
      },
      [],
    )

    const save = useCallback((): Promise<boolean> => {
      if (savePromiseRef.current) return savePromiseRef.current
      const operation = (async () => {
        setBusy(true)
        setSaveState('saving')
        onError('')
        try {
          while (savedRevisionRef.current < revisionRef.current) {
            const savingRevision = revisionRef.current
            const agenda = itemsRef.current.map((entry) =>
              entry.kind === 'project'
                ? {
                    id: entry.id,
                    kind: entry.kind,
                    project_id: entry.project_id,
                  }
                : {
                    id: entry.id,
                    kind: entry.kind,
                    text: entry.text,
                  },
            )
            const saved = await api.updateMeeting(meeting.id, { agenda })
            savedRevisionRef.current = savingRevision
            onSaved(saved)
            if (revisionRef.current === savingRevision) {
              dirtyRef.current = false
              setDirty(false)
              setSaveState('saved')
            }
          }
          return true
        } catch (error) {
          dirtyRef.current = true
          setDirty(true)
          setSaveState('error')
          onError(error instanceof Error ? error.message : '会议议程自动保存失败')
          return false
        } finally {
          setBusy(false)
        }
      })()
      savePromiseRef.current = operation
      void operation.finally(() => {
        if (savePromiseRef.current === operation) savePromiseRef.current = null
      })
      return operation
    }, [meeting.id, onError, onSaved])

    const scheduleSave = useCallback(() => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null
        void save()
      }, 650)
    }, [save])

    const commit = useCallback(
      (next: AgendaEntry[]) => {
        setItems(next)
        itemsRef.current = next
        revisionRef.current += 1
        dirtyRef.current = true
        setDirty(true)
        setSaveState('saving')
        scheduleSave()
      },
      [scheduleSave],
    )

    useImperativeHandle(ref, () => ({
      saveIfDirty: () => {
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current)
          saveTimerRef.current = null
        }
        return dirtyRef.current ? save() : Promise.resolve(true)
      },
    }))

    const projectName = (projectId: number) =>
      meeting.projects.find((project) => project.id === projectId)?.name ??
      '已删除项目'

    const addRow = () => {
      const entry: AgendaEntry = { id: customId(), kind: 'custom', text: '' }
      commit([...itemsRef.current, entry])
      window.setTimeout(() => {
        document
          .querySelector<HTMLInputElement>(`[data-agenda-id="${entry.id}"]`)
          ?.focus()
      }, 0)
    }

    const moveByDrop = (sourceId: string, targetId: string, after: boolean) => {
      if (sourceId === targetId) return
      const source = itemsRef.current.find((entry) => entry.id === sourceId)
      if (!source || source.kind !== 'custom') return
      const next = itemsRef.current.filter((entry) => entry.id !== sourceId)
      const targetIndex = next.findIndex((entry) => entry.id === targetId)
      if (targetIndex < 0) return
      next.splice(targetIndex + (after ? 1 : 0), 0, source)
      commit(next)
    }

    return (
      <section className="page-editor agenda-editor">
        <header className="editor-header">
          <div>
            <span className="eyebrow">AGENDA EDITOR</span>
            <div className="agenda-editor-heading">
              <List size={20} />
              <h2>{copy.agenda}</h2>
            </div>
          </div>
          <div className="editor-actions">
            <button type="button" className="button secondary" onClick={addRow}>
              <Plus size={15} /> 新增行
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => {
                void (async () => {
                  if (await refSave()) onClose()
                })()
              }}
            >
              {busy ? <Loader2 className="spin" size={15} /> : null}
              返回页面
            </button>
          </div>
        </header>

        <div className="editor-hint">
          <List size={14} />
          项目行按项目顺序自动生成并同步项目名称；新增行作为实际项目的父标题，加粗显示且不占项目序号，可通过拖动调整位置。
          修改后自动保存，切换页面时也会提交。
          {dirty && <strong>保存中</strong>}
          {saveState === 'saved' && <span>已自动保存</span>}
          {saveState === 'error' && (
            <button type="button" className="agenda-retry" onClick={() => void save()}>
              保存失败，重试
            </button>
          )}
        </div>

        <div className="agenda-editor-canvas">
          <div className="agenda-editor-caption">
            <strong>{copy.meetingAgenda}</strong>
            <span>项目序号只统计项目行；父标题可以拖动定位，但不参与排序编号。</span>
          </div>
          <div className="agenda-editor-list">
            {items.map((entry) => {
              const project =
                entry.kind === 'project' ? projectName(entry.project_id) : null
              const hint =
                dropHint?.id === entry.id ? (dropHint.after ? 'drop-after' : 'drop-before') : ''
              return (
                <div
                  className={`agenda-row ${entry.kind} ${
                    entry.kind === 'custom' ? 'parent-heading' : ''
                  } ${
                    draggedId === entry.id ? 'dragging' : ''
                  } ${hint}`}
                  key={entry.id}
                  draggable={entry.kind === 'custom'}
                  onDragStart={(event) => {
                    if (entry.kind !== 'custom') return
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('application/x-deck-agenda', entry.id)
                    setDraggedId(entry.id)
                  }}
                  onDragOver={(event) => {
                    if (!draggedId || draggedId === entry.id) return
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'move'
                    const bounds = event.currentTarget.getBoundingClientRect()
                    setDropHint({
                      id: entry.id,
                      after: event.clientY >= bounds.top + bounds.height / 2,
                    })
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    const sourceId =
                      draggedId ||
                      event.dataTransfer.getData('application/x-deck-agenda')
                    const bounds = event.currentTarget.getBoundingClientRect()
                    const after = event.clientY >= bounds.top + bounds.height / 2
                    moveByDrop(sourceId, entry.id, after)
                    setDraggedId(null)
                    setDropHint(null)
                  }}
                  onDragEnd={() => {
                    setDraggedId(null)
                    setDropHint(null)
                  }}
                >
                  <span className="agenda-row-number">
                    {entry.kind === 'custom' ? (
                      <GripVertical size={13} />
                    ) : (
                      String(projectNumbers.get(entry.id) ?? 0).padStart(2, '0')
                    )}
                  </span>
                  {entry.kind === 'project' ? (
                    <>
                      <span className="agenda-project-text">{project}</span>
                      <span className="agenda-row-type">项目</span>
                    </>
                  ) : (
                    <>
                      <input
                        data-agenda-id={entry.id}
                        value={entry.text}
                        placeholder="输入父标题，例如：一、项目背景"
                        onChange={(event) =>
                          commit(
                            itemsRef.current.map((candidate) =>
                              candidate.id === entry.id &&
                              candidate.kind === 'custom'
                                ? { ...candidate, text: event.target.value }
                                : candidate,
                            ),
                          )
                        }
                      />
                      <div className="agenda-row-actions">
                        <button
                          type="button"
                          title="删除此行"
                          onClick={() =>
                            commit(
                              itemsRef.current.filter(
                                (candidate) => candidate.id !== entry.id,
                              ),
                            )
                          }
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )
            })}
            {!items.length && (
              <div className="agenda-editor-empty">
                <List size={28} />
                <p>当前没有 Agenda 行。点击“新增行”开始编辑。</p>
              </div>
            )}
          </div>
          <button type="button" className="agenda-add-row" onClick={addRow}>
            <Plus size={14} /> 新增父标题
          </button>
        </div>
      </section>
    )

    async function refSave() {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      return dirtyRef.current ? save() : true
    }
  },
)
