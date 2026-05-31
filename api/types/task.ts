export type TaskStatus = 'draft' | 'running' | 'review' | 'iterating' | 'completed' | 'failed'
export type TaskPriority = 'high' | 'medium' | 'low'
export type TaskStage = 'prototype' | 'verify' | 'iteration'
export type TaskVerdict = 'pending' | 'pass' | 'fail'
export type TaskRunStatus = 'pending' | 'completed' | 'failed'

export interface StoredTask {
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
  latestSummary: string
  updatedAt: string
  createdAt: string
}

export interface TaskItem extends StoredTask {
  testImageCount: number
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
  search?: string
  status?: TaskStatus | ''
  priority?: TaskPriority | ''
}

export interface CreateTaskInput {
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

export interface UpdateTaskInput {
  title?: string
  description?: string
  owner?: string
  status?: TaskStatus
  priority?: TaskPriority
  developModel?: string
  verifyModel?: string
  expectation?: string
  testConditions?: string
  testImages?: string[]
  latestSummary?: string
}

export interface CreateRunInput {
  stage: TaskStage
  verdict?: TaskVerdict
  notes?: string
  output?: string
}
