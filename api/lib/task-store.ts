import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildExecutionPrompt, buildManualVerificationOutput, executeTask, verifyTask } from './execution-adapter.js'
import type {
  CreateRunInput,
  CreateTaskInput,
  StoredTask,
  TaskDetail,
  TaskFilters,
  TaskItem,
  TaskRun,
  TaskStatus,
  UpdateTaskInput,
} from '../types/task.js'

const DEFAULT_GEMINI_MODEL = 'gemini-3.1-pro-preview'
const FIXED_TEST_OUTPUT_MODEL = 'doubao-seed-1-8'
const AUTO_ITERATION_LIMIT = 8
const RECENT_VERIFY_HINT_WINDOW = 3
const MAX_CUMULATIVE_HINTS = 8
const processingModelVerifyTasks = new Set<string>()
const processingExecutionTasks = new Set<string>()

type VerificationMode = 'manual' | 'model'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const dataDirectory = path.join(__dirname, '../data')
const tasksFile = path.join(dataDirectory, 'tasks.json')
const runsFile = path.join(dataDirectory, 'runs.json')

const seedTasks: StoredTask[] = [
  {
    id: 'task-vision-rule',
    title: '首页文案规则收敛',
    description: '聚焦首页文案类软规则，观察模型输出稳定性并沉淀可复用规则。',
    owner: '产品组',
    status: 'review',
    priority: 'high',
    developModel: DEFAULT_GEMINI_MODEL,
    verifyModel: DEFAULT_GEMINI_MODEL,
    expectation: '输出文案需要控制在 60 字以内，且语气专业、明确、无营销腔。',
    testConditions: '至少提供 2 组对比输入，覆盖常规文案与边界长度场景。',
    testImages: [],
    latestSummary: '第 3 轮输出已生成，等待人工校验。',
    updatedAt: '2026-05-31T09:30:00.000Z',
    createdAt: '2026-05-30T08:20:00.000Z',
  },
  {
    id: 'task-name-tuning',
    title: '功能命名规则打磨',
    description: '验证命名约束在多轮测试中的一致性，减少口语化命名。',
    owner: '策略组',
    status: 'completed',
    priority: 'medium',
    developModel: DEFAULT_GEMINI_MODEL,
    verifyModel: DEFAULT_GEMINI_MODEL,
    expectation: '命名应偏工具化、面向业务人员，避免过度抽象或营销化。',
    testConditions: '校验至少 10 个命名样本，观察是否出现口语化和品牌化措辞。',
    testImages: [],
    latestSummary: '校验通过，已生成合格报告。',
    updatedAt: '2026-05-31T07:15:00.000Z',
    createdAt: '2026-05-29T12:45:00.000Z',
  },
  {
    id: 'task-hard-rule-check',
    title: '硬规则格式输出校验',
    description: '确保模型在固定字段返回时严格遵循格式，不出现额外解释。',
    owner: '研发组',
    status: 'iterating',
    priority: 'high',
    developModel: DEFAULT_GEMINI_MODEL,
    verifyModel: DEFAULT_GEMINI_MODEL,
    expectation: '输出只允许返回“是”或“否”，不允许出现标点与解释内容。',
    testConditions: '覆盖肯定、否定和不确定三类输入，关注固定格式是否被破坏。',
    testImages: [],
    latestSummary: '校验未通过，需继续收紧规则。',
    updatedAt: '2026-05-30T17:45:00.000Z',
    createdAt: '2026-05-30T14:10:00.000Z',
  },
]

const seedRuns: TaskRun[] = [
  {
    id: 'run-vision-1',
    taskId: 'task-vision-rule',
    stage: 'prototype',
    output: '候选输出 1：帮助团队更快完成 PE 规则验证与迭代。',
    verdict: 'pending',
    status: 'completed',
    notes: '初版输出清晰，但还需要进一步收紧语气和字数。',
    createdAt: '2026-05-31T08:40:00.000Z',
  },
  {
    id: 'run-vision-2',
    taskId: 'task-vision-rule',
    stage: 'iteration',
    output: '候选输出 2：让 PE 规则调试更快闭环，结果可追踪、可校验。',
    verdict: 'pending',
    status: 'completed',
    notes: '已进一步缩短长度，等待人工确认是否满足预期。',
    createdAt: '2026-05-31T09:30:00.000Z',
  },
  {
    id: 'run-name-1',
    taskId: 'task-name-tuning',
    stage: 'prototype',
    output: '建议命名：任务工作台、规则校验面板、结果归档页。',
    verdict: 'pending',
    status: 'completed',
    notes: '第一轮候选结果，整体方向正确。',
    createdAt: '2026-05-31T06:20:00.000Z',
  },
  {
    id: 'run-name-2',
    taskId: 'task-name-tuning',
    stage: 'verify',
    output: '人工校验通过，本轮命名方案可以进入产研评审。',
    verdict: 'pass',
    status: 'completed',
    notes: '命名清晰，没有营销化表达。',
    createdAt: '2026-05-31T07:15:00.000Z',
  },
  {
    id: 'run-hard-1',
    taskId: 'task-hard-rule-check',
    stage: 'verify',
    output: '模型仍返回“是。建议继续观察”。',
    verdict: 'fail',
    status: 'completed',
    notes: '规则约束不够严格，仍出现额外补充内容。',
    createdAt: '2026-05-30T17:45:00.000Z',
  },
]

async function ensureStore() {
  await fs.mkdir(dataDirectory, { recursive: true })
  await ensureFile(tasksFile, seedTasks)
  await ensureFile(runsFile, seedRuns)
}

async function ensureFile(filePath: string, payload: unknown) {
  try {
    await fs.access(filePath)
  } catch {
    await fs.writeFile(filePath, JSON.stringify(payload, null, 2), 'utf-8')
  }
}

async function readJson<T>(filePath: string): Promise<T> {
  await ensureStore()
  const raw = await fs.readFile(filePath, 'utf-8')
  return JSON.parse(raw) as T
}

async function writeJson(filePath: string, payload: unknown) {
  const tempFilePath = `${filePath}.${randomUUID()}.tmp`
  await fs.writeFile(tempFilePath, JSON.stringify(payload, null, 2), 'utf-8')
  await fs.rename(tempFilePath, filePath)
}

async function writeStore(tasks: StoredTask[], runs: TaskRun[]) {
  await Promise.all([writeJson(tasksFile, tasks), writeJson(runsFile, runs)])
}

function sortRuns(runs: TaskRun[]) {
  return [...runs].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
}

function getNextTimestamp(values: string[]) {
  const latestTimestamp = values.reduce((max, value) => {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? Math.max(max, parsed) : max
  }, 0)

  return new Date(Math.max(Date.now(), latestTimestamp + 1_000)).toISOString()
}

function getLatestExecutionRun(runs: TaskRun[], taskId: string) {
  return sortRuns(runs.filter((run) => run.taskId == taskId && run.stage != 'verify'))[0] ?? null
}

function getLatestVerifyRun(runs: TaskRun[], taskId: string) {
  return sortRuns(runs.filter((run) => run.taskId == taskId && run.stage == 'verify'))[0] ?? null
}

function getNextVerifyRound(runs: TaskRun[], taskId: string) {
  const latestRound = runs.reduce((max, run) => {
    if (run.taskId != taskId || run.stage != 'verify') {
      return max
    }

    return Math.max(max, run.verifyRound ?? 0)
  }, 0)

  return latestRound + 1
}

function getNextIterationRound(runs: TaskRun[], taskId: string) {
  const latestRound = runs.reduce((max, run) => {
    if (run.taskId != taskId || run.stage != 'iteration') {
      return max
    }

    return Math.max(max, run.iterationRound ?? 0)
  }, 0)

  return latestRound + 1
}

function normalizeTaskStatus(status: TaskStatus): TaskStatus {
  return status
}

function normalizeVerifyModel(model?: string) {
  const trimmed = model?.trim()

  if (!trimmed || trimmed == FIXED_TEST_OUTPUT_MODEL) {
    return DEFAULT_GEMINI_MODEL
  }

  return trimmed
}

function normalizeTask(task: StoredTask): StoredTask {
  return {
    ...task,
    status: normalizeTaskStatus(task.status),
    owner: task.owner || '未指定',
    priority: task.priority || 'medium',
    developModel: task.developModel || DEFAULT_GEMINI_MODEL,
    verifyModel: normalizeVerifyModel(task.verifyModel),
    description: task.description || '待补充任务背景。',
    expectation: task.expectation || '待补充预期目标。',
    testConditions: task.testConditions || '待补充测试条件。',
    testImages: Array.isArray(task.testImages) ? task.testImages : [],
  }
}

export function applyTaskUpdate(currentTask: StoredTask, patch: UpdateTaskInput): StoredTask {
  const normalizedCurrentTask = normalizeTask(currentTask)
  const nextTitle = typeof patch.title == 'string' ? patch.title.trim() : normalizedCurrentTask.title

  if (!nextTitle) {
    throw new Error('任务标题不能为空')
  }

  return {
    ...normalizedCurrentTask,
    title: nextTitle,
    description:
      typeof patch.description == 'string'
        ? patch.description.trim() || '待补充任务背景。'
        : normalizedCurrentTask.description,
    owner:
      typeof patch.owner == 'string'
        ? patch.owner.trim() || '未指定'
        : normalizedCurrentTask.owner,
    status: patch.status ?? normalizedCurrentTask.status,
    priority: patch.priority || normalizedCurrentTask.priority,
    developModel:
      typeof patch.developModel == 'string'
        ? patch.developModel.trim() || DEFAULT_GEMINI_MODEL
        : normalizedCurrentTask.developModel,
    verifyModel:
      typeof patch.verifyModel == 'string'
        ? normalizeVerifyModel(patch.verifyModel)
        : normalizedCurrentTask.verifyModel,
    expectation:
      typeof patch.expectation == 'string'
        ? patch.expectation.trim() || '待补充预期目标。'
        : normalizedCurrentTask.expectation,
    testConditions:
      typeof patch.testConditions == 'string'
        ? patch.testConditions.trim() || '待补充测试条件。'
        : normalizedCurrentTask.testConditions,
    testImages: Array.isArray(patch.testImages)
      ? patch.testImages
        .filter((item): item is string => typeof item == 'string' && item.trim().length > 0)
        .map((item) => item.trim())
      : normalizedCurrentTask.testImages,
    latestSummary:
      typeof patch.latestSummary == 'string'
        ? patch.latestSummary.trim() || normalizedCurrentTask.latestSummary
        : normalizedCurrentTask.latestSummary,
  }
}

function toTaskItems(tasks: StoredTask[], runs: TaskRun[], options?: { includeImages?: boolean }): TaskItem[] {
  return tasks
    .map((rawTask) => {
      const task = normalizeTask(rawTask)
      const relatedRuns = sortRuns(runs.filter((run) => run.taskId == task.id))
      const latestExecutionRun = relatedRuns.find((run) => run.stage != 'verify') ?? null
      const latestVerifyRun = relatedRuns.find((run) => run.stage == 'verify') ?? null
      const testImages = options?.includeImages ? task.testImages : []
      return {
        ...task,
        testImages,
        testImageCount: task.testImages.length,
        latestRunId: relatedRuns[0]?.id ?? null,
        latestExecutionRunId: latestExecutionRun?.id ?? null,
        latestVerifyRunId: latestVerifyRun?.id ?? null,
        runCount: relatedRuns.length,
      }
    })
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
}

function buildOutput(task: StoredTask, stage: CreateRunInput['stage']) {
  const normalizedTask = normalizeTask(task)
  const phaseLabel = stage == 'prototype' ? '首次执行' : stage == 'verify' ? '人工校验' : '迭代执行'
  return `“${normalizedTask.title}” ${phaseLabel} 未返回有效产物，请重新执行。`
}

function buildPendingExecutionOutput(stage: CreateRunInput['stage'], iterationRound?: number) {
  if (stage == 'iteration') {
    return `系统已切换到第 ${iterationRound ?? 1} 轮 PE，正在按这版 PE 生成最新产物，返回后会立即上屏。`
  }

  return '系统已切换到当前 PE，正在基于这版 PE 生成首次产物，返回后会立即上屏。'
}

function buildVerificationSummary(summary: string, issues: string[]) {
  return issues.length
    ? [summary, '', '当前未通过原因：', ...issues.map((issue, index) => `${index + 1}. ${issue}`)].join('\n')
    : summary
}

function sanitizeLegacyRunOutput(run: TaskRun) {
  if (run.stage == 'verify' && run.output.includes('\n\n候选输出：')) {
    return run.output.split('\n\n候选输出：')[0].trim()
  }

  if (
    run.stage != 'verify' &&
    run.output.startsWith('任务：') &&
    run.output.includes('\n预期目标：') &&
    run.output.includes('\n测试条件：')
  ) {
    return '该轮记录为旧版占位产物，建议重新执行以获取真实模型输出。'
  }

  return run.output
}

function inferRunStatus(run: TaskRun) {
  if (run.status == 'pending' || run.status == 'completed' || run.status == 'failed') {
    return run.status
  }

  if (run.stage == 'verify') {
    if (run.verdict == 'pending') {
      return 'pending'
    }

    return 'completed'
  }

  const pendingExecutionOutput =
    run.output.includes('正在基于这版 PE 生成')
    || run.output.includes('正在按这版 PE 生成')
    || run.output.includes('自动迭代已手动停止')
  const pendingExecutionNotes =
    run.notes.includes('系统正在执行')
    || run.notes.includes('本轮 PE 已实时上屏。')

  if (pendingExecutionOutput || pendingExecutionNotes) {
    return run.output.includes('自动迭代已手动停止') ? 'failed' : 'pending'
  }

  return 'completed'
}

function normalizeRun(run: TaskRun): TaskRun {
  return {
    ...run,
    output: sanitizeLegacyRunOutput(run),
    status: inferRunStatus(run),
    issues: Array.isArray(run.issues) ? run.issues : [],
    verifyRound: typeof run.verifyRound == 'number' ? run.verifyRound : undefined,
    iterationRound: typeof run.iterationRound == 'number' ? run.iterationRound : undefined,
  }
}

export function buildRunSummary(
  task: StoredTask,
  stage: CreateRunInput['stage'],
  verdict: TaskRun['verdict'],
  mode: VerificationMode = 'manual',
) {
  if (stage == 'verify' && verdict == 'pass' && mode == 'model') {
    return `“${task.title}” 模型校验通过，等待人工审核。`
  }

  if (stage == 'verify' && verdict == 'pass') {
    return `“${task.title}” 已校验通过，结果可归档。`
  }

  if (stage == 'verify' && verdict == 'fail') {
    return mode == 'model'
      ? `“${task.title}” 模型校验未通过，系统已自动继续迭代。`
      : `“${task.title}” 人工校验未通过，请调整任务配置后重新执行。`
  }

  if (stage == 'iteration') {
    return `“${task.title}” 已生成新一轮迭代结果，等待复核。`
  }

  return `“${task.title}” 已生成 PE 输出，等待校验。`
}

export function resolveRunStatus(
  stage: CreateRunInput['stage'],
  verdict: TaskRun['verdict'],
  mode: VerificationMode = 'manual',
): TaskStatus {
  if (stage == 'verify' && verdict == 'pass' && mode == 'model') {
    return 'review'
  }

  if (stage == 'verify' && verdict == 'pass') {
    return 'completed'
  }

  if (stage == 'verify' && verdict == 'fail') {
    return mode == 'model' ? 'iterating' : 'draft'
  }

  return 'review'
}

function buildRunRecord(
  taskId: string,
  stage: CreateRunInput['stage'],
  verdict: TaskRun['verdict'],
  status: TaskRun['status'],
  notes: string,
  output: string,
  createdAt: string,
  extra?: Pick<TaskRun, 'prompt' | 'issues' | 'sourceRunId' | 'verifyRound' | 'iterationRound'>,
): TaskRun {
  return {
    id: randomUUID(),
    taskId,
    stage,
    verdict,
    status,
    notes,
    output,
    prompt: extra?.prompt,
    issues: extra?.issues,
    sourceRunId: extra?.sourceRunId,
    verifyRound: extra?.verifyRound,
    iterationRound: extra?.iterationRound,
    createdAt,
  }
}

function commitRun(
  tasks: StoredTask[],
  runs: TaskRun[],
  taskIndex: number,
  nextRun: TaskRun,
  options?: {
    mode?: VerificationMode
    status?: TaskStatus
    summary?: string
  },
) {
  const currentTask = tasks[taskIndex]
  runs.unshift(nextRun)
  tasks[taskIndex] = {
    ...currentTask,
    status: options?.status ?? resolveRunStatus(nextRun.stage, nextRun.verdict, options?.mode),
    latestSummary: options?.summary ?? buildRunSummary(currentTask, nextRun.stage, nextRun.verdict, options?.mode),
    updatedAt: nextRun.createdAt,
  }

  return tasks[taskIndex]
}

function updateRun(
  tasks: StoredTask[],
  runs: TaskRun[],
  taskIndex: number,
  runId: string,
  patch: Partial<TaskRun>,
  summary?: string,
) {
  const runIndex = runs.findIndex((run) => run.id == runId)

  if (runIndex == -1) {
    return null
  }

  runs[runIndex] = {
    ...runs[runIndex],
    ...patch,
  }

  if (summary) {
    tasks[taskIndex] = {
      ...tasks[taskIndex],
      latestSummary: summary,
      updatedAt: runs[runIndex].createdAt,
    }
  }

  return runs[runIndex]
}

function updateTaskState(
  tasks: StoredTask[],
  taskIndex: number,
  status: TaskStatus,
  latestSummary: string,
  updatedAt: string,
) {
  tasks[taskIndex] = {
    ...tasks[taskIndex],
    status,
    latestSummary,
    updatedAt,
  }

  return tasks[taskIndex]
}

async function markProcessingFailure(taskId: string, summary: string, runId?: string, output?: string) {
  const [tasks, runs] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const taskIndex = tasks.findIndex((item) => item.id == taskId)

  if (taskIndex == -1) {
    return
  }

  const currentTask = normalizeTask(tasks[taskIndex])
  const updatedAt = getNextTimestamp([...tasks.map((item) => item.updatedAt), ...runs.map((run) => run.createdAt)])

  if (runId) {
    const runIndex = runs.findIndex((run) => run.id == runId)

    if (runIndex != -1) {
      runs[runIndex] = {
        ...runs[runIndex],
        verdict: 'fail',
        status: 'failed',
        notes: summary,
        output: output || summary,
        issues: [],
        createdAt: updatedAt,
      }
    }
  }

  tasks[taskIndex] = {
    ...currentTask,
    status: 'failed',
    latestSummary: `“${currentTask.title}” ${summary}`,
    updatedAt,
  }

  await writeStore(tasks, runs)
}

function shouldAbortAutoLoop(status: TaskStatus) {
  return status == 'draft' || status == 'completed' || status == 'failed'
}

function collectRecentOptimizationHints(runs: TaskRun[], taskId: string, currentVerifyRun: TaskRun) {
  const relatedVerifyRuns = runs
    .filter((run) => run.taskId == taskId && run.stage == 'verify' && run.status == 'completed' && run.verdict == 'fail')
    .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime())

  const prioritizedRuns = [
    currentVerifyRun,
    ...relatedVerifyRuns.filter((run) => run.id != currentVerifyRun.id),
  ].slice(0, RECENT_VERIFY_HINT_WINDOW)

  const seen = new Set<string>()
  const hints: string[] = []

  for (const verifyRun of prioritizedRuns) {
    for (const issue of verifyRun.issues ?? []) {
      const normalized = issue.trim().toLowerCase()

      if (!normalized || seen.has(normalized)) {
        continue
      }

      seen.add(normalized)
      hints.push(issue.trim())

      if (hints.length >= MAX_CUMULATIVE_HINTS) {
        return hints
      }
    }
  }

  return hints
}

function ensureTaskCanCreateRun(task: StoredTask, input: CreateRunInput) {
  if (
    task.status == 'running'
    || task.status == 'iterating'
    || processingModelVerifyTasks.has(task.id)
    || processingExecutionTasks.has(task.id)
  ) {
    throw new Error('当前任务正在执行模型质检或自动迭代，请等待当前流程结束后再操作。')
  }

  if (input.stage == 'verify' && input.verdict == 'pass' && task.status != 'review') {
    throw new Error('当前任务尚未进入可人工归档状态，请先等待模型质检通过。')
  }
}

async function processAutoIteration(taskId: string, verifyRun: TaskRun, attempt: number, improvementHints: string[]) {
  const [tasks, runs] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const taskIndex = tasks.findIndex((item) => item.id == taskId)

  if (taskIndex == -1) {
    return null
  }

  const currentTask = normalizeTask(tasks[taskIndex])

  if (shouldAbortAutoLoop(currentTask.status)) {
    return null
  }

  const aggregatedHints = collectRecentOptimizationHints(runs, taskId, verifyRun)
  const nextPrompt = buildExecutionPrompt(currentTask, {
    verificationSummary: verifyRun.notes,
    improvementHints: aggregatedHints.length ? aggregatedHints : improvementHints,
  })
  const pendingIterationRun = buildRunRecord(
    taskId,
    'iteration',
    'pending',
    'pending',
    `上一轮模型质检已给出优化方向，系统正在强化第 ${attempt} 轮 PE 并生成迭代产物。`,
    '系统正在根据最新质检结论强化 PE，最新产物生成后会立刻启动下一轮模型质检。',
    getNextTimestamp([
      ...tasks.map((item) => item.updatedAt),
      ...runs.map((run) => run.createdAt),
    ]),
    {
      prompt: nextPrompt,
      issues: aggregatedHints.length ? aggregatedHints : improvementHints,
      sourceRunId: verifyRun.id,
      iterationRound: attempt,
    },
  )

  commitRun(tasks, runs, taskIndex, pendingIterationRun, {
    status: 'iterating',
    summary: `“${currentTask.title}” 上一轮模型质检已完成，系统正在根据质检结论强化 PE。`,
  })

  await writeStore(tasks, runs)

  return await completePendingIterationRun(
    taskId,
    pendingIterationRun.id,
    attempt,
    aggregatedHints.length ? aggregatedHints : improvementHints,
  )
}

async function completePendingIterationRun(taskId: string, runId: string, attempt: number, aggregatedHints?: string[]) {
  try {
    const [tasks, runs] = await Promise.all([
      readJson<StoredTask[]>(tasksFile),
      readJson<TaskRun[]>(runsFile),
    ])
    const taskIndex = tasks.findIndex((item) => item.id == taskId)

    if (taskIndex == -1) {
      return null
    }

    const currentTask = normalizeTask(tasks[taskIndex])
    const pendingIterationRun = runs.find((run) => run.id == runId) ?? null
    const sourceVerifyRun = pendingIterationRun?.sourceRunId
      ? runs.find((run) => run.id == pendingIterationRun.sourceRunId) ?? null
      : null
    const improvementHints = aggregatedHints?.length
      ? aggregatedHints
      : pendingIterationRun?.issues?.length
        ? pendingIterationRun.issues
        : sourceVerifyRun?.issues ?? []

    if (!pendingIterationRun || pendingIterationRun.stage != 'iteration' || shouldAbortAutoLoop(currentTask.status)) {
      return null
    }

    const execution = await executeTask(currentTask, {
      verificationSummary: sourceVerifyRun?.notes,
      improvementHints,
    })
    const [latestTasks, latestRuns] = await Promise.all([
      readJson<StoredTask[]>(tasksFile),
      readJson<TaskRun[]>(runsFile),
    ])
    const latestTaskIndex = latestTasks.findIndex((item) => item.id == taskId)

    if (latestTaskIndex == -1) {
      return null
    }

    const latestTask = normalizeTask(latestTasks[latestTaskIndex])

    if (shouldAbortAutoLoop(latestTask.status)) {
      return null
    }

    const completedAt = getNextTimestamp([
      ...latestTasks.map((item) => item.updatedAt),
      ...latestRuns.map((run) => run.createdAt),
    ])

    updateRun(
      latestTasks,
      latestRuns,
      latestTaskIndex,
      pendingIterationRun.id,
      {
        output: execution.output,
        prompt: execution.prompt,
        issues: improvementHints,
        status: 'completed',
        notes: `系统已根据最新质检结论完成第 ${attempt} 轮 PE 强化并生成最新产物。`,
        createdAt: completedAt,
      },
      `“${latestTask.title}” 第 ${attempt} 轮 PE 重写已完成，正在启动下一轮模型质检。`,
    )

    const nextVerifyRun = buildRunRecord(
      taskId,
      'verify',
      'pending',
      'pending',
      `第 ${attempt + 1} 轮模型质检已启动，系统正在校验最新产物。`,
      '模型质检执行中，完成后会立即刷新本轮结论。',
      getNextTimestamp([
        ...latestTasks.map((item) => item.updatedAt),
        ...latestRuns.map((run) => run.createdAt),
      ]),
      {
        sourceRunId: pendingIterationRun.id,
        verifyRound: getNextVerifyRound(latestRuns, taskId),
      },
    )

    commitRun(latestTasks, latestRuns, latestTaskIndex, nextVerifyRun, {
      status: 'running',
      summary: `“${latestTask.title}” 第 ${attempt + 1} 轮模型质检已启动，正在校验最新产物。`,
    })

    await writeStore(latestTasks, latestRuns)

    return nextVerifyRun.id
  } catch (error) {
    const message = error instanceof Error ? error.message : '自动迭代执行异常，请稍后重试。'
    await markProcessingFailure(
      taskId,
      `自动迭代执行异常：${message}`,
      runId,
      `自动迭代执行异常：${message}`,
    )
    return null
  }
}

async function processExecutionRun(taskId: string, runId: string, stage: CreateRunInput['stage']) {
  if (processingExecutionTasks.has(taskId)) {
    return
  }

  processingExecutionTasks.add(taskId)

  try {
    const [tasks, runs] = await Promise.all([
      readJson<StoredTask[]>(tasksFile),
      readJson<TaskRun[]>(runsFile),
    ])
    const taskIndex = tasks.findIndex((item) => item.id == taskId)

    if (taskIndex == -1) {
      return
    }

    const currentTask = normalizeTask(tasks[taskIndex])
    const currentRun = runs.find((run) => run.id == runId) ?? null

    if (!currentRun || currentRun.stage == 'verify') {
      return
    }

    const execution = await executeTask(currentTask)
    const [latestTasks, latestRuns] = await Promise.all([
      readJson<StoredTask[]>(tasksFile),
      readJson<TaskRun[]>(runsFile),
    ])
    const latestTaskIndex = latestTasks.findIndex((item) => item.id == taskId)

    if (latestTaskIndex == -1) {
      return
    }

    const latestTask = normalizeTask(latestTasks[latestTaskIndex])
    const pendingRun = latestRuns.find((run) => run.id == runId) ?? null

    if (!pendingRun || pendingRun.stage == 'verify' || latestTask.status == 'completed' || latestTask.status == 'failed') {
      return
    }

    const completedAt = getNextTimestamp([
      ...latestTasks.map((item) => item.updatedAt),
      ...latestRuns.map((run) => run.createdAt),
    ])
    const completedNotes = stage == 'iteration'
      ? '本轮 PE 已完成执行，最新产物已上屏，可继续启动模型质检。'
      : '当前 PE 已完成首次执行，最新产物已上屏，可继续启动模型质检。'
    const completedSummary = stage == 'iteration'
      ? `“${latestTask.title}” 已生成新一轮迭代结果，等待复核。`
      : `“${latestTask.title}” 已生成 PE 输出，等待校验。`

    updateRun(
      latestTasks,
      latestRuns,
      latestTaskIndex,
      runId,
      {
        output: execution.output,
        prompt: execution.prompt,
        status: 'completed',
        notes: completedNotes,
        createdAt: completedAt,
      },
      completedSummary,
    )

    updateTaskState(latestTasks, latestTaskIndex, 'review', completedSummary, completedAt)
    await writeStore(latestTasks, latestRuns)
  } catch (error) {
    const message = error instanceof Error ? error.message : '执行异常，请稍后重试。'
    await markProcessingFailure(taskId, `执行异常：${message}`, runId, `执行异常：${message}`)
  } finally {
    processingExecutionTasks.delete(taskId)
  }
}

async function continueModelVerification(taskId: string, pendingVerifyRunId: string, attempt: number): Promise<void> {
  const [tasks, runs] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const taskIndex = tasks.findIndex((item) => item.id == taskId)

  if (taskIndex == -1) {
    return
  }

  const currentTask = normalizeTask(tasks[taskIndex])

  if (shouldAbortAutoLoop(currentTask.status)) {
    return
  }

  const pendingVerifyRun = runs.find((run) => run.id == pendingVerifyRunId) ?? null
  const candidateRunId = pendingVerifyRun?.sourceRunId
  const candidateRun = candidateRunId
    ? runs.find((run) => run.id == candidateRunId) ?? null
    : getLatestExecutionRun(runs, taskId)

  if (!candidateRun) {
    await markProcessingFailure(taskId, '模型校验中断：缺少可供校验的候选结果。', pendingVerifyRunId)
    return
  }

  let verification

  try {
    verification = await verifyTask(currentTask, candidateRun.output)
  } catch (error) {
    const message = error instanceof Error ? error.message : '模型校验执行异常，请稍后重试。'
    await markProcessingFailure(taskId, `模型校验执行异常：${message}`, pendingVerifyRunId)
    return
  }

  const [freshTasks, freshRuns] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const freshTaskIndex = freshTasks.findIndex((item) => item.id == taskId)

  if (freshTaskIndex == -1) {
    return
  }

  const freshTask = normalizeTask(freshTasks[freshTaskIndex])

  if (shouldAbortAutoLoop(freshTask.status)) {
    return
  }

  const freshPendingVerifyRun = freshRuns.find((run) => run.id == pendingVerifyRunId) ?? null
  const resolvedCandidateRunId = freshPendingVerifyRun?.sourceRunId || candidateRun.id
  const resolvedCandidateRun = freshRuns.find((run) => run.id == resolvedCandidateRunId) ?? candidateRun
  const verifyRound = freshPendingVerifyRun?.verifyRound ?? getNextVerifyRound(freshRuns, taskId)
  const verifyCompletedAt = getNextTimestamp([
    ...freshTasks.map((item) => item.updatedAt),
    ...freshRuns.map((run) => run.createdAt),
  ])
  const verifySummary = buildRunSummary(freshTask, 'verify', verification.verdict, 'model')
  const verifyRun = updateRun(
    freshTasks,
    freshRuns,
    freshTaskIndex,
    pendingVerifyRunId,
    {
      verdict: verification.verdict,
        status: 'completed',
      notes: verification.summary,
      output: buildVerificationSummary(verification.summary, verification.issues),
      issues: verification.issues,
      sourceRunId: resolvedCandidateRun.id,
      verifyRound,
      createdAt: verifyCompletedAt,
    },
    verifySummary,
  ) ?? buildRunRecord(
    taskId,
    'verify',
    verification.verdict,
    'completed',
    verification.summary,
    buildVerificationSummary(verification.summary, verification.issues),
    verifyCompletedAt,
    {
      issues: verification.issues,
      sourceRunId: resolvedCandidateRun.id,
      verifyRound,
    },
  )

  updateTaskState(
    freshTasks,
    freshTaskIndex,
    resolveRunStatus('verify', verification.verdict, 'model'),
    verifySummary,
    verifyCompletedAt,
  )

  await writeStore(freshTasks, freshRuns)

  if (verification.verdict == 'pass') {
    return
  }

  if (attempt == AUTO_ITERATION_LIMIT) {
    const limitAt = getNextTimestamp([
      ...freshTasks.map((item) => item.updatedAt),
      ...freshRuns.map((run) => run.createdAt),
    ])
    updateTaskState(
      freshTasks,
      freshTaskIndex,
      'draft',
      `“${currentTask.title}” 连续 ${AUTO_ITERATION_LIMIT} 轮模型校验未通过，请优化规则后重试。`,
      limitAt,
    )
    await writeStore(freshTasks, freshRuns)
    return
  }

  const nextPendingVerifyRunId = await processAutoIteration(taskId, verifyRun, attempt, verification.issues)

  if (!nextPendingVerifyRunId) {
    return
  }

  await continueModelVerification(taskId, nextPendingVerifyRunId, attempt + 1)
}

async function processModelVerification(taskId: string, initialVerifyRunId: string) {
  if (processingModelVerifyTasks.has(taskId)) {
    return
  }

  processingModelVerifyTasks.add(taskId)

  try {
    await continueModelVerification(taskId, initialVerifyRunId, 1)
  } finally {
    processingModelVerifyTasks.delete(taskId)
  }
}

export async function listTasks(filters: TaskFilters) {
  const [tasks, runs] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const keyword = filters.search?.trim().toLowerCase() ?? ''

  return toTaskItems(tasks, runs).filter((task) => {
    const statusMatched = !filters.status || task.status == filters.status
    const priorityMatched = !filters.priority || task.priority == filters.priority
    const searchMatched =
      !keyword ||
      [task.title, task.description, task.expectation, task.testConditions, task.latestSummary, task.owner]
        .join(' ')
        .toLowerCase()
        .includes(keyword)

    return statusMatched && priorityMatched && searchMatched
  })
}

export async function getTaskDetail(taskId: string): Promise<TaskDetail | null> {
  const [tasks, runs] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const task = toTaskItems(tasks, runs, { includeImages: true }).find((item) => item.id == taskId)

  if (!task) {
    return null
  }

  return {
    task,
    runs: sortRuns(runs.filter((run) => run.taskId == taskId)).map(normalizeRun),
  }
}

export async function createTask(input: CreateTaskInput) {
  const tasks = await readJson<StoredTask[]>(tasksFile)
  const now = getNextTimestamp(tasks.flatMap((task) => [task.createdAt, task.updatedAt]))
  const nextTask: StoredTask = {
    id: randomUUID(),
    title: input.title,
    description: input.description,
    owner: input.owner,
    status: 'draft',
    priority: input.priority,
    developModel: input.developModel,
    verifyModel: normalizeVerifyModel(input.verifyModel),
    expectation: input.expectation,
    testConditions: input.testConditions,
    testImages: input.testImages,
    latestSummary: '任务已创建，等待首次执行。',
    updatedAt: now,
    createdAt: now,
  }

  tasks.unshift(nextTask)
  await writeJson(tasksFile, tasks)

  return {
    ...nextTask,
    testImageCount: nextTask.testImages.length,
    latestRunId: null,
    runCount: 0,
  }
}

export async function updateTask(taskId: string, patch: UpdateTaskInput) {
  const [tasks, runs] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const taskIndex = tasks.findIndex((item) => item.id == taskId)

  if (taskIndex == -1) {
    return null
  }

  const updatedAt = getNextTimestamp([...tasks.map((item) => item.updatedAt), ...runs.map((run) => run.createdAt)])

  tasks[taskIndex] = {
    ...applyTaskUpdate(tasks[taskIndex], patch),
    updatedAt,
  }
  await writeJson(tasksFile, tasks)

  return toTaskItems(tasks, runs, { includeImages: true }).find((item) => item.id == taskId) ?? null
}

export async function deleteTask(taskId: string) {
  const [tasks, runs] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const taskIndex = tasks.findIndex((item) => item.id == taskId)

  if (taskIndex == -1) {
    return false
  }

  const nextTasks = tasks.filter((item) => item.id != taskId)
  const nextRuns = runs.filter((run) => run.taskId != taskId)

  await Promise.all([writeJson(tasksFile, nextTasks), writeJson(runsFile, nextRuns)])
  return true
}

export async function stopTaskIteration(taskId: string) {
  const [tasks, runs] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const taskIndex = tasks.findIndex((item) => item.id == taskId)

  if (taskIndex == -1) {
    return null
  }

  const currentTask = normalizeTask(tasks[taskIndex])
  const updatedAt = getNextTimestamp([...tasks.map((item) => item.updatedAt), ...runs.map((run) => run.createdAt)])
  const pendingRunIndexes = runs.reduce<number[]>((indexes, run, index) => {
    if (run.taskId == taskId && run.status == 'pending' && (run.stage == 'iteration' || run.stage == 'verify')) {
      indexes.push(index)
    }

    return indexes
  }, [])

  for (const pendingRunIndex of pendingRunIndexes) {
    const pendingRun = runs[pendingRunIndex]
    const stopNotes = pendingRun.stage == 'verify'
      ? '自动迭代已手动关闭，当前模型质检停止继续推进。'
      : '自动迭代已手动关闭，本轮 PE 强化已停止继续推进。'
    const stopOutput = pendingRun.stage == 'verify'
      ? '自动迭代已手动停止。当前质检流程已终止，可调整任务配置后重新发起执行。'
      : '自动迭代已手动停止。请调整任务配置后重新发起执行。'

    runs[pendingRunIndex] = {
      ...pendingRun,
      status: 'failed',
      verdict: 'fail',
      notes: stopNotes,
      output: stopOutput,
      issues: pendingRun.stage == 'verify' ? ['自动迭代已手动停止，本轮质检未继续推进。'] : [],
      createdAt: updatedAt,
    }
  }

  tasks[taskIndex] = {
    ...currentTask,
    status: 'draft',
    latestSummary: `“${currentTask.title}” 已手动关闭自动迭代，可继续编辑后重新发起执行。`,
    updatedAt,
  }

  await writeStore(tasks, runs)
  return toTaskItems(tasks, runs, { includeImages: true }).find((item) => item.id == taskId) ?? null
}

export async function createTaskRun(taskId: string, input: CreateRunInput) {
  const [tasks, runs] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const taskIndex = tasks.findIndex((item) => item.id == taskId)

  if (taskIndex == -1) {
    return null
  }

  const currentTask = tasks[taskIndex]
  const normalizedTask = normalizeTask(currentTask)
  ensureTaskCanCreateRun(normalizedTask, input)
  const latestExecutionRun = getLatestExecutionRun(runs, taskId)
  const trimmedNotes = input.notes?.trim()
  let output = input.output?.trim()
  let notes = trimmedNotes || '已记录新的执行动作。'
  let verdict = input.verdict ?? 'pending'
  let prompt: string | undefined
  let issues: string[] | undefined
  let sourceRunId: string | undefined
  let iterationRound: number | undefined

  if (input.stage == 'prototype' || input.stage == 'iteration') {
    if (!output) {
      prompt = buildExecutionPrompt(normalizedTask)

      if (input.stage == 'iteration') {
        iterationRound = getNextIterationRound(runs, taskId)
      }

      const pendingRun = buildRunRecord(
        taskId,
        input.stage,
        'pending',
        'pending',
        input.stage == 'iteration'
          ? `系统正在执行第 ${iterationRound ?? 1} 轮 PE 修改，本轮 PE 已实时上屏。`
          : '系统正在执行当前 PE，本轮 PE 已实时上屏。',
        buildPendingExecutionOutput(input.stage, iterationRound),
        getNextTimestamp([...tasks.map((item) => item.updatedAt), ...runs.map((run) => run.createdAt)]),
        {
          prompt,
          iterationRound,
        },
      )

      commitRun(tasks, runs, taskIndex, pendingRun, {
        status: 'running',
        summary: input.stage == 'iteration'
          ? `“${normalizedTask.title}” 已启动新一轮 PE 执行，本轮修改后的 PE 已实时上屏。`
          : `“${normalizedTask.title}” 已启动执行，当前 PE 已实时上屏。`,
      })

      await writeStore(tasks, runs)
      void processExecutionRun(taskId, pendingRun.id, input.stage)

      return {
        task: toTaskItems(tasks, runs, { includeImages: true }).find((item) => item.id == taskId) ?? null,
        run: normalizeRun(pendingRun),
      }
    }

    if (input.stage == 'iteration') {
      iterationRound = getNextIterationRound(runs, taskId)
    }

    notes = trimmedNotes || '已基于当前 PE 生成最新产物，可继续启动模型校验。'
  }

  if (input.stage == 'verify') {
    let candidateRun =
      latestExecutionRun ||
      (input.output?.trim()
        ? {
            id: 'manual-output',
            taskId,
            stage: 'iteration',
            verdict: 'pending',
            status: 'completed',
            notes: '手动提供的待校验输出。',
            output: input.output.trim(),
            createdAt: getNextTimestamp(runs.map((run) => run.createdAt)),
          }
        : null)

    if (!candidateRun) {
      throw new Error('请先发起执行，生成候选结果后再进行校验。')
    }

    if (input.verdict) {
      notes = trimmedNotes || (input.verdict == 'pass' ? '人工确认当前结果已符合预期，可归档复用。' : '人工确认当前结果未达预期，需要继续迭代。')
      output = buildManualVerificationOutput(candidateRun, input.verdict, notes)
      verdict = input.verdict
      issues = input.verdict == 'fail' ? ['人工审核未通过，请结合备注继续迭代。'] : []
      sourceRunId = candidateRun.id
    } else {
      const pendingVerifyRun = buildRunRecord(
        taskId,
        'verify',
        'pending',
        'pending',
        '模型校验已启动，系统正在后台执行校验与自动迭代。',
        '模型校验执行中，完成后会自动刷新最新质检结果。',
        getNextTimestamp([...tasks.map((item) => item.updatedAt), ...runs.map((run) => run.createdAt)]),
        {
          sourceRunId: candidateRun.id,
          verifyRound: getNextVerifyRound(runs, taskId),
        },
      )

      commitRun(tasks, runs, taskIndex, pendingVerifyRun, {
        status: 'running',
        summary: `“${normalizedTask.title}” 已启动模型校验，系统正在后台执行。`,
      })

      await writeStore(tasks, runs)
      void processModelVerification(taskId, pendingVerifyRun.id)

      return {
        task: toTaskItems(tasks, runs, { includeImages: true }).find((item) => item.id == taskId) ?? null,
        run: normalizeRun(pendingVerifyRun),
      }
    }
  }

  const nextRun = buildRunRecord(
    taskId,
    input.stage,
    verdict,
    input.stage == 'verify' && verdict == 'pending' ? 'pending' : 'completed',
    notes,
    output || buildOutput(normalizedTask, input.stage),
    getNextTimestamp(runs.map((run) => run.createdAt)),
    {
      prompt,
      issues,
      sourceRunId,
      iterationRound,
    },
  )

  commitRun(tasks, runs, taskIndex, nextRun, {
    mode: input.stage == 'verify' ? 'manual' : undefined,
  })

  await writeStore(tasks, runs)

  return {
    task: toTaskItems(tasks, runs, { includeImages: true }).find((item) => item.id == taskId) ?? null,
    run: normalizeRun(nextRun),
  }
}

export async function getTaskRun(taskId: string, runId: string) {
  const detail = await getTaskDetail(taskId)

  if (!detail) {
    return null
  }

  const run = detail.runs.find((item) => item.id == runId)

  if (!run) {
    return null
  }

  return {
    task: detail.task,
    run: normalizeRun(run),
  }
}

export async function resumePendingTaskRuns() {
  const [tasks, runs] = await Promise.all([
    readJson<StoredTask[]>(tasksFile),
    readJson<TaskRun[]>(runsFile),
  ])
  const latestRunsByTask = new Map<string, TaskRun>()

  for (const run of sortRuns(runs)) {
    if (!latestRunsByTask.has(run.taskId)) {
      latestRunsByTask.set(run.taskId, run)
    }
  }

  for (const task of tasks) {
    const latestRun = latestRunsByTask.get(task.id)

    if (!latestRun || latestRun.verdict != 'pending') {
      continue
    }

    if (latestRun.stage == 'verify') {
      void continueModelVerification(task.id, latestRun.id, latestRun.verifyRound ?? 1)
      continue
    }

    if (latestRun.stage == 'prototype') {
      void processExecutionRun(task.id, latestRun.id, 'prototype')
      continue
    }

    if (task.status == 'iterating') {
      void (async () => {
        const nextVerifyRunId = await completePendingIterationRun(task.id, latestRun.id, latestRun.iterationRound ?? 1)

        if (nextVerifyRunId) {
          await continueModelVerification(task.id, nextVerifyRunId, (latestRun.iterationRound ?? 1) + 1)
        }
      })()
      continue
    }

    void processExecutionRun(task.id, latestRun.id, 'iteration')
  }
}
