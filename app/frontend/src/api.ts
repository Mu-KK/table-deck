import type {
  AgendaEntry,
  Asset,
  Meeting,
  MeetingSummary,
  Page,
  PageSplitResult,
  Project,
  ProjectKind,
} from './types'

class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const form = init?.body instanceof FormData
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(form ? {} : { 'Content-Type': 'application/json' }),
      ...init?.headers,
    },
  })
  if (!response.ok) {
    let message = response.statusText
    try {
      const body = await response.json()
      message = body?.detail ?? message
    } catch {
      // Keep the HTTP status text when the response is not JSON.
    }
    throw new ApiError(String(message), response.status)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export const api = {
  meetings: () => request<MeetingSummary[]>('/meetings'),
  meeting: (id: number) => request<Meeting>(`/meetings/${id}`),
  createMeeting: (body: {
    name: string
    meeting_date: string | null
    country: string | null
  }) =>
    request<Meeting>('/meetings', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateMeeting: (
    id: number,
    body: Partial<
      Pick<MeetingSummary, 'name' | 'meeting_date' | 'country'> & {
        agenda: (AgendaEntry | string)[]
      }
    >,
  ) =>
    request<Meeting>(`/meetings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteMeeting: (id: number) =>
    request<void>(`/meetings/${id}`, { method: 'DELETE' }),
  createProject: (
    meetingId: number,
    body: { name: string; kind: ProjectKind; note?: string | null },
  ) =>
    request<Project>(`/meetings/${meetingId}/projects`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateProject: (
    id: number,
    body: Partial<Pick<Project, 'name' | 'kind' | 'note'>>,
  ) =>
    request<Project>(`/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteProject: (id: number) =>
    request<void>(`/projects/${id}`, { method: 'DELETE' }),
  pages: (projectId: number) =>
    request<Page[]>(`/projects/${projectId}/pages`),
  createPage: (
    projectId: number,
    body: { title: string; page_type: 'custom' | 'divider' },
  ) =>
    request<Page>(`/projects/${projectId}/pages`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updatePage: (
    id: number,
    body: {
      title?: string
      visible?: boolean
      payload?: Page['payload']
      version?: number
    },
  ) =>
    request<Page>(`/pages/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  splitPage: (
    id: number,
    body: {
      split_at: string
      title: string
      payload: Page['payload']
      version: number
    },
  ) =>
    request<PageSplitResult>(`/pages/${id}/split`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reorderPages: (
    projectId: number,
    pages: { id: number; sort_order: number; visible: boolean }[],
  ) =>
    request<Page[]>(`/projects/${projectId}/pages/order`, {
      method: 'PUT',
      body: JSON.stringify({ pages }),
    }),
  deletePage: (id: number) =>
    request<void>(`/pages/${id}`, { method: 'DELETE' }),
  uploadAsset: async (pageId: number, file: File | Blob): Promise<Asset> => {
    const form = new FormData()
    const filename = file instanceof File ? file.name : 'pasted-image.png'
    form.append('file', file, filename)
    return request<Asset>(`/pages/${pageId}/assets`, {
      method: 'POST',
      body: form,
    })
  },
}
