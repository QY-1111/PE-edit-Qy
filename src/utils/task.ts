import type { TaskItem, TaskRun, TaskRunStatus, TaskStage, TaskStatus, TaskVerdict } from '@/types/task'

export type BadgeTone = 'neutral' | 'sky' | 'amber' | 'emerald' | 'rose'

export function getTaskMetrics(tasks: TaskItem[]) {
  return {
    total: tasks.length,
    running: tasks.filter((task) => task.status == 'running').length,
    review: tasks.filter((task) => task.status == 'review').length,
    iterating: tasks.filter((task) => task.status == 'iterating').length,
    completed: tasks.filter((task) => task.status == 'completed').length,
    failed: tasks.filter((task) => task.status == 'failed').length,
    draft: tasks.filter((task) => task.status == 'draft').length,
  }
}

export function getNextExecutionStage(runs: TaskRun[]): TaskStage {
  const latestExecutionRun = runs.find((run) => run.stage != 'verify')

  if (!latestExecutionRun) {
    return 'prototype'
  }

  const hasVerifyForLatestExecution = runs.some((run) => run.stage == 'verify' && run.sourceRunId == latestExecutionRun.id)
  return hasVerifyForLatestExecution ? 'iteration' : 'prototype'
}

export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}

export function getTaskStatusPresentation(status: TaskStatus) {
  const dictionary: Record<TaskStatus, { label: string; tone: BadgeTone }> = {
    draft: { label: '待执行', tone: 'neutral' },
    running: { label: '运行中', tone: 'sky' },
    review: { label: '待人工审核', tone: 'amber' },
    iterating: { label: '自动迭代中', tone: 'amber' },
    completed: { label: '已完成', tone: 'emerald' },
    failed: { label: '执行异常', tone: 'rose' },
  }

  return dictionary[status]
}

export function getVerdictPresentation(verdict: TaskVerdict) {
  const dictionary: Record<TaskVerdict, { label: string; tone: BadgeTone }> = {
    pending: { label: '待判断', tone: 'amber' },
    pass: { label: '通过', tone: 'emerald' },
    fail: { label: '未通过', tone: 'rose' },
  }

  return dictionary[verdict]
}

export function getRunStatusPresentation(status: TaskRunStatus) {
  const dictionary: Record<TaskRunStatus, { label: string; tone: BadgeTone }> = {
    pending: { label: '处理中', tone: 'sky' },
    completed: { label: '已完成', tone: 'emerald' },
    failed: { label: '失败', tone: 'rose' },
  }

  return dictionary[status]
}

export function getRunStageLabel(stage: TaskStage) {
  const dictionary: Record<TaskStage, string> = {
    prototype: '首次执行',
    verify: '校验',
    iteration: '迭代执行',
  }

  return dictionary[stage]
}

export function getRunRoundLabel(run: TaskRun) {
  if (run.stage == 'verify' && run.verifyRound) {
    return `第 ${run.verifyRound} 轮校验`
  }

  if (run.stage == 'iteration' && run.iterationRound) {
    return `第 ${run.iterationRound} 轮自动迭代`
  }

  return ''
}
