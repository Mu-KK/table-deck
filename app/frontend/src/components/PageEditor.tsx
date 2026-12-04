import {
  FileImage,
  GripVertical,
  ImagePlus,
  Loader2,
  RotateCcw,
  Save,
  Scissors,
  StickyNote,
  Type,
} from 'lucide-react'
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react'

import { api } from '../api'
import {
  effectiveSummaryNote,
  isSummaryPage,
  reportLocale,
  summaryNoteDefault,
} from '../lib/localization'
import { withScheduleConversionColumn } from '../lib/scheduleColumns'
import { clipboardPasteTables } from '../lib/tablePaste'
import type {
  Asset,
  FlexibleTable,
  ImageAlign,
  ImageLayout,
  Page,
  PagePayload,
  TextBlock,
} from '../types'
import { tableVariantForPage } from '../report/measure'
import { SpreadsheetTable } from './SpreadsheetTable'

interface Props {
  page: Page
  projectName: string
  meetingCountry: string | null
  onSaved: (page: Page) => void
  onPageSplit: (source: Page, continuation: Page) => void
  onError: (message: string) => void
}

export interface PageEditorHandle {
  saveIfDirty: () => Promise<boolean>
}

function newId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export const PageEditor = forwardRef<PageEditorHandle, Props>(function PageEditor(
  { page, projectName, meetingCountry, onSaved, onPageSplit, onError },
  ref,
) {
  const locale = reportLocale(meetingCountry)
  const summaryPage = isSummaryPage(page)
  const pageVariant = tableVariantForPage(page)
  const [title, setTitle] = useState(page.title)
  const [payload, setPayload] = useState<PagePayload>(page.payload)
  const [assets, setAssets] = useState<Asset[]>(page.assets)
  const [summaryDraft, setSummaryDraft] = useState(
    effectiveSummaryNote(page, locale),
  )
  const [busy, setBusy] = useState(false)
  const [imageBusy, setImageBusy] = useState(false)
  const [imageDragActive, setImageDragActive] = useState(false)
  const [splitBusy, setSplitBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [message, setMessage] = useState('')
  const [draggedBlockKey, setDraggedBlockKey] = useState<string | null>(null)
  const [blockDropHint, setBlockDropHint] = useState<{
    key: string
    after: boolean
  } | null>(null)
  const payloadRef = useRef(payload)
  const titleRef = useRef(title)
  const dirtyRef = useRef(false)
  const savePromiseRef = useRef<Promise<boolean> | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setTitle(page.title)
    titleRef.current = page.title
    setPayload(page.payload)
    payloadRef.current = page.payload
    setAssets(page.assets)
    setSummaryDraft(effectiveSummaryNote(page, locale))
    dirtyRef.current = false
    setDirty(false)
    setMessage('')
  }, [locale, page.id, page.version])

  const tables = payload.tables ?? []
  const texts = payload.texts ?? []
  const autoReportLabel = [title.trim(), projectName.trim()].filter(Boolean).join('-')
  const hasReportLabelOverride = Object.prototype.hasOwnProperty.call(
    payload,
    'report_header_label',
  )
  const reportLabel = hasReportLabelOverride
    ? (payload.report_header_label ?? '')
    : autoReportLabel
  const order = useMemo(() => {
    const valid = [
      ...tables.map((table) => `table:${table.id}`),
      ...assets.map((asset) => `asset:${asset.id}`),
      ...texts.map((text) => `text:${text.id}`),
    ]
    const saved = (payload.content_order ?? []).filter((key) => valid.includes(key))
    const implicit = [
      ...tables.map((table) => `table:${table.id}`),
      ...texts.map((text) => `text:${text.id}`),
    ].filter((key) => !saved.includes(key))
    return [...saved, ...implicit]
  }, [assets, payload.content_order, tables, texts])

  const commitPayload = (next: PagePayload) => {
    payloadRef.current = next
    setPayload(next)
    dirtyRef.current = true
    setDirty(true)
  }

  const removeTable = (tableId: string) => {
    const current = payloadRef.current
    const key = `table:${tableId}`
    commitPayload({
      ...current,
      tables: (current.tables ?? []).filter((item) => item.id !== tableId),
      content_order: (current.content_order ?? []).filter((item) => item !== key),
    })
  }

  const removeAsset = (assetId: number) => {
    const current = payloadRef.current
    const key = `asset:${assetId}`
    commitPayload({
      ...current,
      content_order: (current.content_order ?? []).filter((item) => item !== key),
    })
  }

  const updateImageLayout = (assetId: number, patch: Partial<ImageLayout>) => {
    const current = payloadRef.current
    const key = String(assetId)
    const existing = current.image_layouts?.[key] ?? {
      width: 100,
      align: 'center' as ImageAlign,
    }
    const width = Math.max(25, Math.min(100, Number(patch.width ?? existing.width)))
    commitPayload({
      ...current,
      image_layouts: {
        ...(current.image_layouts ?? {}),
        [key]: {
          width,
          align: patch.align ?? existing.align,
        },
      },
    })
  }

  const addTables = (parsed: ReturnType<typeof clipboardPasteTables>) => {
    if (!parsed.length) return false
    const created: FlexibleTable[] = parsed.map((table) => ({
      id: newId('table'),
      rows: table.rows,
      header_rows: table.headerRows,
      ...(table.spans?.length ? { spans: table.spans } : {}),
    }))
    commitPayload({
      ...payload,
      tables: [...tables, ...created],
      content_order: [...order, ...created.map((table) => `table:${table.id}`)],
    })
    setMessage(`已粘贴 ${created.length} 张表`)
    return true
  }

  const uploadImages = async (files: File[]) => {
    if (!files.length) return false
    setImageBusy(true)
    onError('')
    try {
      const created: Asset[] = []
      for (const file of files) {
        created.push(await api.uploadAsset(page.id, file))
      }
      setAssets((current) => [...current, ...created])
      commitPayload({
        ...payloadRef.current,
        content_order: [
          ...(payloadRef.current.content_order ?? []),
          ...created.map((item) => `asset:${item.id}`),
        ],
      })
      setMessage(`已加入 ${created.length} 张图片`)
    } catch (error) {
      onError(error instanceof Error ? error.message : '图片上传失败')
    } finally {
      setImageBusy(false)
    }
    return true
  }

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      const parsed = clipboardPasteTables(event.clipboardData)
      if (parsed.length) {
        event.preventDefault()
        addTables(parsed)
        return
      }
      const images = Array.from(event.clipboardData?.items ?? [])
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .filter((file): file is File => Boolean(file))
      if (images.length) {
        event.preventDefault()
        void uploadImages(images)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  })

  const save = (): Promise<boolean> => {
    if (savePromiseRef.current) return savePromiseRef.current
    const operation = (async () => {
      let payloadToSave = payloadRef.current
      if (summaryPage && !payloadToSave.summary_note?.trim()) {
        payloadToSave = {
          ...payloadToSave,
          summary_note: summaryNoteDefault(locale),
        }
        payloadRef.current = payloadToSave
        setPayload(payloadToSave)
        setSummaryDraft(summaryNoteDefault(locale))
      }
      setBusy(true)
      onError('')
      try {
        const saved = await api.updatePage(page.id, {
          title: titleRef.current,
          payload: payloadToSave,
          version: page.version,
        })
        onSaved(saved)
        dirtyRef.current = false
        setDirty(false)
        setMessage('已保存')
        return true
      } catch (error) {
        onError(error instanceof Error ? error.message : '保存失败')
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
  }

  useImperativeHandle(ref, () => ({
    saveIfDirty: () => (dirtyRef.current ? save() : Promise.resolve(true)),
  }))

  const move = (key: string, direction: -1 | 1) => {
    const index = order.indexOf(key)
    const target = index + direction
    if (index < 0 || target < 0 || target >= order.length) return
    const next = [...order]
    ;[next[index], next[target]] = [next[target], next[index]]
    commitPayload({ ...payload, content_order: next })
  }

  const moveBlockTo = (key: string, targetKey: string, after: boolean) => {
    if (key === targetKey) return
    const next = order.filter((item) => item !== key)
    const targetIndex = next.indexOf(targetKey)
    if (targetIndex < 0) return
    next.splice(targetIndex + (after ? 1 : 0), 0, key)
    commitPayload({ ...payloadRef.current, content_order: next })
  }

  const splitFromBlock = async (key: string) => {
    if (splitBusy) return
    setSplitBusy(true)
    onError('')
    try {
      const result = await api.splitPage(page.id, {
        split_at: key,
        title: titleRef.current.trim() || page.title,
        payload: payloadRef.current,
        version: page.version,
      })
      onPageSplit(result.source, result.continuation)
    } catch (error) {
      onError(error instanceof Error ? error.message : '手动分页失败')
    } finally {
      setSplitBusy(false)
    }
  }

  const startBlockDrag = (event: DragEvent<HTMLButtonElement>, key: string) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-deck-block', key)
    event.dataTransfer.setData('text/plain', key)
    setDraggedBlockKey(key)
  }

  const updateBlockDropHint = (event: DragEvent<HTMLDivElement>, key: string) => {
    if (!draggedBlockKey || draggedBlockKey === key) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const bounds = event.currentTarget.getBoundingClientRect()
    setBlockDropHint({ key, after: event.clientY >= bounds.top + bounds.height / 2 })
  }

  const dropBlock = (event: DragEvent<HTMLDivElement>, targetKey: string) => {
    event.preventDefault()
    const sourceKey =
      draggedBlockKey || event.dataTransfer.getData('application/x-deck-block')
    const hint = blockDropHint?.key === targetKey ? blockDropHint.after : true
    if (sourceKey) moveBlockTo(sourceKey, targetKey, hint)
    setDraggedBlockKey(null)
    setBlockDropHint(null)
  }

  const finishBlockDrag = () => {
    setDraggedBlockKey(null)
    setBlockDropHint(null)
  }

  const isImageFileDrag = (event: DragEvent<HTMLDivElement>) =>
    Array.from(event.dataTransfer.items ?? []).some(
      (item) => item.kind === 'file' && item.type.startsWith('image/'),
    )

  const onImageDrag = (event: DragEvent<HTMLDivElement>) => {
    if (!isImageFileDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    setImageDragActive(true)
  }

  const onImageDragLeave = (event: DragEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null
    if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
      setImageDragActive(false)
    }
  }

  const onImageDrop = (event: DragEvent<HTMLDivElement>) => {
    const images = Array.from(event.dataTransfer.files).filter((file) =>
      file.type.startsWith('image/'),
    )
    if (!images.length) return
    event.preventDefault()
    event.stopPropagation()
    setImageDragActive(false)
    void uploadImages(images)
  }

  return (
    <section className="page-editor">
      <header className="editor-header">
        <div className="editor-title-fields">
          <span className="eyebrow">PAGE EDITOR</span>
          <label className="editor-title-field">
            <span>页面标签</span>
            <input
              className="page-title-input"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value)
                titleRef.current = event.target.value
                dirtyRef.current = true
                setDirty(true)
              }}
            />
          </label>
          <label className="editor-title-field report-label-field">
            <span>
              汇报页标签
              <em>默认自动追加项目名称，留空则不显示</em>
            </span>
            <div>
              <input
                value={reportLabel}
                placeholder="留空则不显示页标签"
                onChange={(event) => {
                  commitPayload({
                    ...payloadRef.current,
                    report_header_label: event.target.value,
                  })
                }}
              />
              <button
                type="button"
                title="恢复自动生成：页面标签-项目名称"
                disabled={!hasReportLabelOverride}
                onClick={() => {
                  const next = { ...payloadRef.current }
                  delete next.report_header_label
                  commitPayload(next)
                }}
              >
                <RotateCcw size={12} /> 恢复自动
              </button>
            </div>
          </label>
          <label className="editor-title-field editor-style-field">
            <span>
              表格样式
              <em>自动识别页面标题与表头，也可手动指定</em>
            </span>
            <select
              value={payload.table_variant ?? ''}
              onChange={(event) => {
                const next = { ...payloadRef.current }
                if (event.target.value) {
                  next.table_variant = event.target.value as never
                } else {
                  delete next.table_variant
                }
                commitPayload(next)
              }}
            >
              <option value="">自动识别</option>
              <option value="default">默认</option>
              <option value="schedule">进度计划 / 日期列</option>
              <option value="supplier">供应商信息</option>
              <option value="scoring">设备评分表</option>
              <option value="summary">总结 / 评分汇总</option>
            </select>
          </label>
        </div>
        <div className="editor-actions">
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              const text: TextBlock = { id: newId('text'), text: '' }
              commitPayload({
                ...payload,
                texts: [...texts, text],
                content_order: [...order, `text:${text.id}`],
              })
            }}
          >
            <Type size={15} /> 添加文字
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={imageBusy}
            onClick={() => fileInput.current?.click()}
          >
            {imageBusy ? <Loader2 className="spin" size={15} /> : <ImagePlus size={15} />}
            插入图片
          </button>
          <button type="button" className="button primary" disabled={busy} onClick={() => void save()}>
            {busy ? <Loader2 className="spin" size={15} /> : <Save size={15} />}
            保存
          </button>
          <input
            ref={fileInput}
            className="visually-hidden"
            type="file"
            accept="image/*"
            multiple
            onChange={(event) => {
              void uploadImages(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
        </div>
      </header>

      <div className="editor-hint">
        <GripVertical size={14} />
        在空白处按 Ctrl+V 粘贴 Excel 表格或截图，也可把多张图片直接拖入页面；拖动内容右上角把手可调整表格、图片和文字顺序。
        点击“从此处分页”可将当前块及后续内容移动到紧随其后的同名新页。
        汇报页标签可单独覆盖或留空；“恢复自动”会重新生成“页面标签-项目名称”。
        内容会保留在页面中，点击“保存”写入数据库。
        {dirty && <strong>未保存</strong>}
        {message && <span>{message}</span>}
      </div>

      <div
        className={`page-canvas ${imageDragActive ? 'image-drop-active' : ''}`}
        onDragEnter={onImageDrag}
        onDragOver={onImageDrag}
        onDragLeave={onImageDragLeave}
        onDrop={onImageDrop}
      >
        {imageDragActive && (
          <div className="image-drop-overlay">
            <ImagePlus size={28} />
            <strong>松开即可加入图片</strong>
            <span>支持一次拖入多张图片，加入后可调整顺序、宽度和对齐。</span>
          </div>
        )}
        {order.length === 0 ? (
          <div className="empty-canvas">
            <FileImage size={36} />
            <h2>粘贴第一张表或截图</h2>
            <p>支持 Excel 单元格、网页表格、Markdown 表格和图片。</p>
          </div>
        ) : (
          order.map((key) => {
            const [kind, id] = key.split(':', 2)
            const index = order.indexOf(key)
            const blockClassName = `block-wrap ${
              draggedBlockKey === key ? 'dragging' : ''
            } ${
              blockDropHint?.key === key
                ? blockDropHint.after
                  ? 'drop-after'
                  : 'drop-before'
                : ''
            }`
            const controls = (
              <div className="block-move">
                <button
                  type="button"
                  className="block-drag-handle"
                  draggable
                  title="拖动调整内容顺序"
                  onDragStart={(event) => startBlockDrag(event, key)}
                  onDragEnd={finishBlockDrag}
                >
                  <GripVertical size={11} /> 拖动排序
                </button>
                <button type="button" disabled={index === 0} onClick={() => move(key, -1)}>
                  上移
                </button>
                <button
                  type="button"
                  disabled={index === order.length - 1}
                  onClick={() => move(key, 1)}
                >
                  下移
                </button>
                <button
                  type="button"
                  className="block-page-break"
                  disabled={index === 0 || splitBusy || busy || imageBusy}
                  title={
                    index === 0
                      ? '原页至少需要保留一个内容块'
                      : '当前块及后续内容移动到紧随其后的新页'
                  }
                  onClick={() => void splitFromBlock(key)}
                >
                  {splitBusy ? <Loader2 className="spin" size={10} /> : <Scissors size={10} />}
                  从此处分页
                </button>
              </div>
            )
            if (kind === 'table') {
              const table = tables.find((item) => item.id === id)
              if (!table) return null
              const displayTable = withScheduleConversionColumn(
                table,
                pageVariant,
                locale,
              )
              return (
                <div
                  className={blockClassName}
                  key={key}
                  onDragOver={(event) => updateBlockDropHint(event, key)}
                  onDragLeave={(event) => {
                    const nextTarget = event.relatedTarget as Node | null
                    if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
                      setBlockDropHint((current) => (current?.key === key ? null : current))
                    }
                  }}
                  onDrop={(event) => dropBlock(event, key)}
                >
                  {controls}
                  <SpreadsheetTable
                    table={displayTable}
                    variant={pageVariant}
                    readOnlyColumns={
                      displayTable.auto_schedule
                        ? [displayTable.auto_schedule.column]
                        : []
                    }
                    onSave={save}
                    tableNumber={
                      order
                        .slice(0, index)
                        .filter((item) => item.startsWith('table:')).length + 1
                    }
                    onChange={(next) => {
                      const normalized = withScheduleConversionColumn(
                        next,
                        pageVariant,
                        locale,
                      )
                      commitPayload({
                        ...payload,
                        tables: tables.map((item) =>
                          item.id === id ? normalized : item,
                        ),
                      })
                    }}
                    onDelete={() => removeTable(table.id)}
                  />
                </div>
              )
            }
            if (kind === 'asset') {
              const asset = assets.find((item) => item.id === Number(id))
              if (!asset) return null
              const imageLayout = payload.image_layouts?.[id] ?? {
                width: 100,
                align: 'center' as ImageAlign,
              }
              return (
                <div
                  className={blockClassName}
                  key={key}
                  onDragOver={(event) => updateBlockDropHint(event, key)}
                  onDragLeave={(event) => {
                    const nextTarget = event.relatedTarget as Node | null
                    if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
                      setBlockDropHint((current) => (current?.key === key ? null : current))
                    }
                  }}
                  onDrop={(event) => dropBlock(event, key)}
                >
                  {controls}
                  <figure className="image-block">
                    <div className={`image-block-preview align-${imageLayout.align}`}>
                      <img
                        src={asset.url ?? `/api/assets/${asset.id}`}
                        alt={asset.filename ?? '页面图片'}
                        style={{ width: `${imageLayout.width}%` }}
                      />
                    </div>
                    <div className="image-settings">
                      <label>
                        <span>显示宽度</span>
                        <input
                          type="range"
                          min="25"
                          max="100"
                          step="5"
                          value={imageLayout.width}
                          onChange={(event) =>
                            updateImageLayout(asset.id, {
                              width: Number(event.target.value),
                            })
                          }
                        />
                        <strong>{imageLayout.width}%</strong>
                      </label>
                      <div className="image-align-options" role="group" aria-label="图片对齐">
                        {(
                          [
                            ['left', '左对齐'],
                            ['center', '居中'],
                            ['right', '右对齐'],
                          ] as const
                        ).map(([align, label]) => (
                          <button
                            type="button"
                            key={align}
                            className={imageLayout.align === align ? 'active' : ''}
                            onClick={() => updateImageLayout(asset.id, { align })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <figcaption>
                      {asset.filename ?? `图片 #${asset.id}`}
                      <button
                        type="button"
                        onClick={() => removeAsset(asset.id)}
                      >
                        从页面移除
                      </button>
                    </figcaption>
                  </figure>
                </div>
              )
            }
            const text = texts.find((item) => item.id === id)
            if (!text) return null
            return (
              <div
                className={blockClassName}
                key={key}
                onDragOver={(event) => updateBlockDropHint(event, key)}
                onDragLeave={(event) => {
                  const nextTarget = event.relatedTarget as Node | null
                  if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
                    setBlockDropHint((current) => (current?.key === key ? null : current))
                  }
                }}
                onDrop={(event) => dropBlock(event, key)}
              >
                {controls}
                <textarea
                  className="text-block"
                  value={text.text}
                  placeholder="输入说明、结论或备注"
                  onChange={(event) =>
                    commitPayload({
                      ...payload,
                      texts: texts.map((item) =>
                        item.id === id ? { ...item, text: event.target.value } : item,
                      ),
                    })
                  }
                />
              </div>
            )
          })
        )}
      </div>

      {summaryPage && (
        <section className="summary-fixed-note">
          <header>
            <span>
              <StickyNote size={16} />
              <strong>{locale === 'zh' ? '总结固定 Note' : 'Fixed Summary Note'}</strong>
            </span>
            <small>
              {locale === 'zh'
                ? '固定在最后一张 Summary 表格下方，可编辑但不可移除'
                : 'Pinned below the final Summary table; editable and always present'}
            </small>
          </header>
          <textarea
            value={summaryDraft}
            placeholder="输入 页面备注"
            onChange={(event) => {
              const value = event.target.value
              setSummaryDraft(value)
              commitPayload({
                ...payloadRef.current,
                summary_note: value,
              })
            }}
            onBlur={() => {
              if (summaryDraft.trim()) return
              const value = summaryNoteDefault(locale)
              setSummaryDraft(value)
              commitPayload({
                ...payloadRef.current,
                summary_note: value,
              })
            }}
          />
        </section>
      )}
    </section>
  )
})
