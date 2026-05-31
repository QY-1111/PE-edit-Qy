import type {
  CreateRunPayload,
  CreateTaskPayload,
  TaskDetail,
  TaskFilters,
  TaskItem,
  TaskRun,
  UpdateTaskPayload,
} from '@/types/task'

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api'

interface ApiResponse<T> {
  success: boolean
  data: T
  message: string
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
    },
    ...options,
  })
  const rawText = await response.text()
  const contentType = response.headers.get('content-type') || ''
  let payload: ApiResponse<T> | null = null

  if (rawText.trim()) {
    try {
      payload = JSON.parse(rawText) as ApiResponse<T>
    } catch {
      const preview = rawText.trim().slice(0, 120)
      throw new Error(preview || `接口返回了无法解析的内容（${contentType || 'unknown'}）`)
    }
  }

  if (!payload) {
    throw new Error(response.ok ? '接口返回为空，未能读取有效结果。' : `请求失败（${response.status}）`)
  }

  if (!response.ok || !payload.success) {
    throw new Error(payload.message || `请求失败（${response.status}）`)
  }

  return payload.data
}

function buildQuery(filters: TaskFilters) {
  const searchParams = new URLSearchParams()

  if (filters.search.trim()) {
    searchParams.set('search', filters.search.trim())
  }

  if (filters.status != 'all') {
    searchParams.set('status', filters.status)
  }

  const query = searchParams.toString()
  return query ? `?${query}` : ''
}

export const taskApi = {
  getTasks(filters: TaskFilters) {
    return request<TaskItem[]>(`/tasks${buildQuery(filters)}`)
  },
  getTaskDetail(taskId: string, options?: RequestInit) {
    return request<TaskDetail>(`/tasks/${taskId}`, options)
  },
  getTaskRun(taskId: string, runId: string, options?: RequestInit) {
    return request<{ task: TaskItem; run: TaskRun }>(`/tasks/${taskId}/runs/${runId}`, options)
  },
  createTask(payload: CreateTaskPayload) {
    return request<TaskItem>('/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },
  updateTask(taskId: string, payload: UpdateTaskPayload) {
    return request<TaskItem>(`/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },
  stopTaskIteration(taskId: string) {
    return request<TaskItem>(`/tasks/${taskId}/stop-iteration`, {
      method: 'POST',
    })
  },
  deleteTask(taskId: string) {
    return request<{ id: string }>(`/tasks/${taskId}`, {
      method: 'DELETE',
    })
  },
  createRun(taskId: string, payload: CreateRunPayload) {
    return request<{ task: TaskItem; run: TaskRun }>(`/tasks/${taskId}/runs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },
}
