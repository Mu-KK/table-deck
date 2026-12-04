import type { AgendaEntry, Meeting, Page, Project } from '../types'

export type ReportLocale = 'zh' | 'en'

/**
 * The application is Chinese-only by design; country is kept as optional
 * metadata so imported data stays compatible, but it never changes the copy.
 */
export function isChinaCountry(_country: string | null | undefined) {
  return true
}

export function reportLocale(_country: string | null | undefined): ReportLocale {
  return 'zh'
}

/** Summary notes are user-authored only; there is no built-in business copy. */
export function summaryNoteDefault(_locale: ReportLocale) {
  return ''
}

export function effectiveSummaryNote(
  page: Page,
  _locale: ReportLocale,
): string {
  return page.payload.summary_note?.trim() ?? ''
}

export function isSummaryPage(page: Page) {
  return page.key === 'summary' || /^(summary|总结)$/i.test(page.title.trim())
}

export function effectiveReportHeaderLabel(page: Page, projectName: string) {
  if (Object.prototype.hasOwnProperty.call(page.payload, 'report_header_label')) {
    return page.payload.report_header_label ?? ''
  }
  return [page.title.trim(), projectName.trim()].filter(Boolean).join('-')
}

function legacyAgendaId(index: number, text: string) {
  let hash = 2166136261
  for (const char of text) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return `custom-legacy-${index}-${(hash >>> 0).toString(36)}`
}

export function defaultAgendaItems(meeting: Meeting): AgendaEntry[] {
  const projects = [...meeting.projects].sort(
    (left, right) => left.sort_order - right.sort_order || left.id - right.id,
  )
  const projectById = new Map(projects.map((project) => [project.id, project]))
  const parsed: AgendaEntry[] = []
  const seenProjects = new Set<number>()
  const seenIds = new Set<string>()

  for (const [index, raw] of (meeting.agenda ?? []).entries()) {
    if (typeof raw === 'string') {
      const project = projects.find((candidate) => candidate.name.trim() === raw.trim())
      if (project) {
        if (!seenProjects.has(project.id)) {
          seenProjects.add(project.id)
          parsed.push({
            id: `project-${project.id}`,
            kind: 'project',
            project_id: project.id,
          })
        }
      } else if (raw.trim()) {
        let id = legacyAgendaId(index, raw)
        while (seenIds.has(id)) id = `${id}-${index}`
        seenIds.add(id)
        parsed.push({ id, kind: 'custom', text: raw })
      }
      continue
    }

    if (raw.kind === 'project') {
      if (
        raw.project_id &&
        projectById.has(raw.project_id) &&
        !seenProjects.has(raw.project_id)
      ) {
        seenProjects.add(raw.project_id)
        parsed.push({
          id: raw.id || `project-${raw.project_id}`,
          kind: 'project',
          project_id: raw.project_id,
        })
      }
      continue
    }

    let id = raw.id || `custom-${index}`
    while (seenIds.has(id)) id = `${id}-${index}`
    seenIds.add(id)
    parsed.push({ id, kind: 'custom', text: raw.text ?? '' })
  }

  if (!parsed.length) {
    return projects.map((project) => ({
      id: `project-${project.id}`,
      kind: 'project' as const,
      project_id: project.id,
    }))
  }

  const projectEntries: AgendaEntry[] = projects.map((project) => ({
    id: `project-${project.id}`,
    kind: 'project',
    project_id: project.id,
  }))
  const projectSlots = parsed.flatMap((entry, index) =>
    entry.kind === 'project' ? [index] : [],
  )
  const normalized = [...parsed]
  projectSlots.forEach((slot, index) => {
    const project = projectEntries[index]
    if (project) normalized[slot] = project
  })
  if (projectEntries.length > projectSlots.length) {
    const insertAt = projectSlots.length ? projectSlots[projectSlots.length - 1] + 1 : 0
    normalized.splice(insertAt, 0, ...projectEntries.slice(projectSlots.length))
  }
  return normalized
}

export function agendaItemsForMeeting(meeting: Meeting): AgendaEntry[] {
  return defaultAgendaItems(meeting)
}

export function agendaProjectNumbers(items: AgendaEntry[]) {
  const numbers = new Map<string, number>()
  let projectNumber = 0
  for (const item of items) {
    if (item.kind === 'project') {
      projectNumber += 1
      numbers.set(item.id, projectNumber)
    }
  }
  return numbers
}

export function projectKindForMeeting(_country: string | null | undefined) {
  return 'cn' as const
}

export function reportCopy(
  _country: string | null | undefined,
  projectCount: number,
  pageCount: number,
) {
  return {
    agenda: '汇报议程',
    projects: '章节',
    pages: '页面',
    projectUnit: `${projectCount} 个章节`,
    pageUnit: `${pageCount} 页`,
    projectKindCn: '章节',
    projectKindOverseas: '章节',
    finalPrice: '分隔页',
    meetingAgenda: '汇报议程',
    preparing: '正在排版…',
    noDate: '未设置日期',
  }
}

export function agendaProjectIndex(items: AgendaEntry[], projects: Project[]) {
  const byId = new Map(projects.map((project, index) => [project.id, index]))
  return items.map((item) =>
    item.kind === 'project' ? (byId.get(item.project_id) ?? -1) : -1,
  )
}