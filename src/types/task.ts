export type TaskStatus = 'draft' | 'running' | 'review' | 'iterating' | 'completed' | 'failed'
export type TaskPriority = 'high' | 'medium' | 'low'
export type TaskStage = 'prototype' | 'verify' | 'iteration'
export type TaskVerdict = 'pending' | 'pass' | 'fail'
export type TaskRunStatus = 'pending' | 'completed' | 'failed'

export interface TaskItem {
  id: string
  title: string
  description: string
  owner: string
  status: TaskStatus
  priority: TaskPriority
  developModel: string
  verifyModel: string
  expectation: string
  testConditions: string
  testImages: string[]
  testImageCount: number
  latestSummary: string
  updatedAt: string
  createdAt: string
  latestRunId: string | null
  latestExecutionRunId: string | null
  latestVerifyRunId: string | null
  runCount: number
}

export interface TaskRun {
  id: string
  taskId: string
  stage: TaskStage
  output: string
  verdict: TaskVerdict
  status: TaskRunStatus
  notes: string
  prompt?: string
  issues?: string[]
  sourceRunId?: string
  verifyRound?: number
  iterationRound?: number
  createdAt: string
}

export interface TaskDetail {
  task: TaskItem
  runs: TaskRun[]
}

export interface TaskFilters {
  search: string
  status: TaskStatus | 'all'
}

export interface CreateTaskPayload {
  title: string
  description: string
  owner: string
  priority: TaskPriority
  developModel: string
  verifyModel: string
  expectation: string
  testConditions: string
  testImages: string[]
}

export interface UpdateTaskPayload extends Partial<CreateTaskPayload> {
  status?: TaskStatus
  latestSummary?: string
}

export interface CreateRunPayload {
  stage: TaskStage
  verdict?: TaskVerdict
  notes?: string
  output?: string
}
