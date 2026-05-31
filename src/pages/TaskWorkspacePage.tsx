﻿﻿﻿﻿﻿﻿﻿﻿﻿﻿import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Bot, CheckCircle2, Eye, LoaderCircle, PauseCircle, Play, ShieldAlert } from 'lucide-react'
import { taskApi } from '@/lib/api'
import { bentoCardClassName, bentoInnerCardClassName, bentoShellClassName, getToneClass } from '@/lib/bento-ui'
import type { TaskDetail, TaskRun } from '@/types/task'
import { resolveExecutionPromptForDisplay } from '@/utils/prompt-template'
import { formatDateTime, getNextExecutionStage, getRunRoundLabel, getRunStageLabel, getRunStatusPresentation, getTaskStatusPresentation, getVerdictPresentation } from '@/utils/task'

type RunActionType = 'execute' | 'modelVerify' | 'pass'

interface LoadDetailOptions {
  silent?: boolean
}

interface LiveSession {
  action: RunActionType
  state: 'running' | 'completed' | 'failed'
  errorMessage?: string
}

const FIXED_TEST_OUTPUT_MODEL = 'doubao-seed-1-8'

const liveActionLabelMap: Record<RunActionType, string> = {
  execute: '生成最新产物',
  modelVerify: '模型质检与自动迭代',
  pass: '结束任务',
}

function getVerificationDisplayContent(output: string, issues: string[]) {
  if (!issues.length) {
    return output
  }

  const [summaryOnly] = output.split('\n\n当前未通过原因：')
  return summaryOnly.trim() || output
}

function getExecutionRunDisplayOutput(run: TaskRun) {
  const output = run.output?.trim()

  if (!output) {
    return '该轮产物暂未返回。'
  }

  return output
}

export default function TaskWorkspacePage() {
  const { taskId = '' } = useParams()
  const [detail, setDetail] = useState<TaskDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('')
  const [activeRunAction, setActiveRunAction] = useState<RunActionType | null>(null)
  const [liveSession, setLiveSession] = useState<LiveSession | null>(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [stoppingIteration, setStoppingIteration] = useState(false)
  const requestInFlightRef = useRef(false)
  const requestVersionRef = useRef(0)
  const activeRequestControllerRef = useRef<AbortController | null>(null)

  const loadDetail = useCallback(async (options?: LoadDetailOptions) => {
    const silent = options?.silent ?? false

    if (!taskId) {
      setDetail(null)
      setErrorMessage('未找到有效任务，无法加载工作台。')
      setLoading(false)
      setRefreshing(false)
      return
    }

    if (silent && requestInFlightRef.current) {
      return
    }

    const controller = new AbortController()
    activeRequestControllerRef.current = controller
    const requestVersion = requestVersionRef.current + 1
    requestVersionRef.current = requestVersion
    requestInFlightRef.current = true

    if (silent) {
      setRefreshing(true)
    } else {
      setLoading(true)
      setErrorMessage('')
    }

    try {
      const data = await taskApi.getTaskDetail(taskId, { signal: controller.signal })

      if (controller.signal.aborted || requestVersion != requestVersionRef.current) {
        return
      }

      setDetail(data)
      setLastSyncedAt(new Date().toISOString())
      setErrorMessage('')
    } catch (error) {
      if ((error instanceof DOMException && error.name == 'AbortError') || controller.signal.aborted || requestVersion != requestVersionRef.current) {
        return
      }

      if (!silent) {
        setErrorMessage(error instanceof Error ? error.message : '任务详情加载失败')
      }
    } finally {
      if (requestVersion == requestVersionRef.current) {
        requestInFlightRef.current = false
        if (silent) {
          setRefreshing(false)
        } else {
          setLoading(false)
        }
      }
    }
  }, [taskId])

  useEffect(() => {
    void loadDetail()
  }, [loadDetail])

  useEffect(() => {
    return () => {
      activeRequestControllerRef.current?.abort()
      requestVersionRef.current += 1
      requestInFlightRef.current = false
    }
  }, [taskId])

  useEffect(() => {
    const shouldFastRefresh = liveSession?.state == 'running' || detail?.task.status == 'iterating' || detail?.task.status == 'running'
    let cancelled = false
    let timer = 0

    const scheduleRefresh = () => {
      const hidden = document.visibilityState == 'hidden'
      const delay = hidden ? 8_000 : shouldFastRefresh ? 1_200 : 2_500

      timer = window.setTimeout(async () => {
        await loadDetail({ silent: true })

        if (!cancelled) {
          scheduleRefresh()
        }
      }, delay)
    }

    scheduleRefresh()

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [liveSession?.state, detail?.task.status, loadDetail])

  const latestExecutionRun = useMemo(() => detail?.runs.find((run) => run.stage != 'verify') ?? null, [detail])
  const latestVerifyRunForCurrentExecution = useMemo(() => {
    if (!detail || !latestExecutionRun) {
      return null
    }

    return detail.runs.find((run) => run.stage == 'verify' && run.sourceRunId == latestExecutionRun.id) ?? null
  }, [detail, latestExecutionRun])
  const latestVerifyRun = useMemo(() => {
    if (!detail) {
      return null
    }

    if (detail.task.latestVerifyRunId) {
      return detail.runs.find((run) => run.id == detail.task.latestVerifyRunId) ?? detail.runs.find((run) => run.stage == 'verify') ?? null
    }

    return detail.runs.find((run) => run.stage == 'verify') ?? null
  }, [detail])
  const verificationTimeline = useMemo(() => detail?.runs.filter((run) => run.stage == 'verify') ?? [], [detail])
  const latestExecutionSourceVerifyRun = useMemo(() => {
    if (!detail || !latestExecutionRun?.sourceRunId) {
      return null
    }

    return detail.runs.find((run) => run.id == latestExecutionRun.sourceRunId && run.stage == 'verify') ?? null
  }, [detail, latestExecutionRun])
  const executionTimeline = useMemo(() => {
    if (!detail) {
      return []
    }

    const verifyRuns = detail.runs.filter((run) => run.stage == 'verify')

    return detail.runs
      .filter((run) => run.stage != 'verify')
      .map((executionRun) => ({
        executionRun,
        verifyRun: verifyRuns.find((run) => run.sourceRunId == executionRun.id) ?? null,
      }))
  }, [detail])

  function handleRunAction(type: RunActionType) {
    if (activeRunAction) {
      return
    }

    setErrorMessage('')
    setActiveRunAction(type)
    setLiveSession({
      action: type,
      state: 'running',
    })

    void (async () => {
      try {
        let payload

        if (type == 'execute') {
          payload = {
            stage: getNextExecutionStage(detail?.runs ?? []),
            notes: '已基于当前任务配置生成最新产物，请继续启动模型校验。',
          } as const
        } else if (type == 'modelVerify') {
          const freshDetail = await taskApi.getTaskDetail(taskId)
          const freshLatestExecutionRun = freshDetail.runs.find((run) => run.stage != 'verify') ?? null

          setDetail(freshDetail)

          if (freshDetail.task.status == 'running' || freshDetail.task.status == 'iterating') {
            throw new Error('当前模型质检或自动迭代已在后台执行中，页面会持续自动刷新最新进度。')
          }

          if (!freshLatestExecutionRun || freshLatestExecutionRun.status != 'completed') {
            throw new Error('请先等待当前最新产物生成完成，再启动模型质检。')
          }

          payload = {
            stage: 'verify',
          } as const
        } else {
          payload = {
            stage: 'verify',
            verdict: 'pass',
            notes: '人工确认当前结果已符合预期，可归档复用。',
          } as const
        }

        const result = await taskApi.createRun(taskId, payload)
        setDetail((current) => {
          if (!current) {
            return current
          }

          return {
            task: result.task,
            runs: [result.run, ...current.runs.filter((run) => run.id != result.run.id)],
          }
        })
        await loadDetail({ silent: true })
        setLiveSession((current) => (current ? { ...current, state: 'completed' } : current))
      } catch (error) {
        const message = error instanceof Error ? error.message : '任务操作失败'
        setErrorMessage(message)
        setLiveSession((current) => {
          if (!current) {
            return current
          }

          if (type == 'modelVerify' && message.includes('已在后台执行中')) {
            return null
          }

          return { ...current, state: 'failed', errorMessage: message }
        })
      } finally {
        setActiveRunAction(null)
      }
    })()
  }

  function handleStopIteration() {
    if (stoppingIteration) {
      return
    }

    const confirmed = window.confirm(`确认关闭任务“${task.title}”的自动迭代吗？关闭后任务会停止自动强化 PE 和后续模型质检。`)

    if (!confirmed) {
      return
    }

    setErrorMessage('')
    setStoppingIteration(true)

    void (async () => {
      try {
        const nextTask = await taskApi.stopTaskIteration(taskId)
        setDetail((current) => current ? { ...current, task: nextTask } : current)
        await loadDetail({ silent: true })
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : '关闭迭代失败')
      } finally {
        setStoppingIteration(false)
      }
    })()
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 px-4 py-10 text-slate-100">
        <div className="mx-auto max-w-7xl">
          <div className={`rounded-[30px] p-6 ${bentoShellClassName}`}>
            <div className="flex items-center gap-3 text-sm text-slate-300">
              <LoaderCircle className="h-4 w-4 animate-spin text-sky-300" />
              正在加载任务工作台...
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (!detail) {
    return (
      <div className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100">
        <Link to="/" className="text-sm text-sky-200">返回任务总览</Link>
      </div>
    )
  }

  const task = detail.task
  const statusMeta = getTaskStatusPresentation(task.status)
  const displayStatusMeta = liveSession?.state == 'running' ? getTaskStatusPresentation('running') : statusMeta
  const latestPrompt = latestExecutionRun?.prompt?.trim()
  const currentPE = resolveExecutionPromptForDisplay(task, latestPrompt)
  const currentOutput = latestExecutionRun?.output?.trim() || '等待最新产物上屏。'
  const displayedVerifyRun = latestVerifyRunForCurrentExecution ?? latestVerifyRun
  const latestIssues = displayedVerifyRun?.issues ?? []
  const latestExecutionRunStatus = latestExecutionRun?.status
    ? getRunStatusPresentation(latestExecutionRun.status)
    : null
  const backendExecutionRunning = latestExecutionRun?.status == 'pending' && !activeRunAction
  const showingPreviousVerifyResult = Boolean(displayedVerifyRun && !latestVerifyRunForCurrentExecution && latestVerifyRun)
  const verificationContent = displayedVerifyRun?.output?.trim()
    ? getVerificationDisplayContent(displayedVerifyRun.output.trim(), latestIssues)
    : liveSession?.action == 'modelVerify' && liveSession.state == 'running'
      ? '模型校验执行中，最新质检分析返回后会自动上屏。'
      : latestExecutionRun?.status == 'pending'
        ? latestVerifyRun?.output?.trim()
          ? '当前最新产物仍在生成，顶部先展示最近一次质检结果。'
          : '当前最新产物仍在生成，产物返回后才会启动对应质检。'
        : '当前最新产物尚未启动质检。'
  const verificationMeta = displayedVerifyRun ? getVerdictPresentation(displayedVerifyRun.verdict) : null
  const canManualApprove = latestVerifyRunForCurrentExecution?.verdict == 'pass' && task.status != 'completed'
  const canStopActiveFlow = task.status == 'running' || task.status == 'iterating'
  const backendVerificationRunning = latestVerifyRunForCurrentExecution?.status == 'pending' && !activeRunAction
  const backendAutoIterating =
    task.status == 'iterating'
    && latestVerifyRunForCurrentExecution?.verdict == 'fail'
    && !activeRunAction
  const latestVerifyFailed = latestVerifyRunForCurrentExecution?.verdict == 'fail'
  const waitingForVerifyToFinish =
    latestVerifyRunForCurrentExecution?.status == 'pending'
    && latestExecutionRun?.stage != 'iteration'
  const statusTimestamp = lastSyncedAt || task.updatedAt
  const outputPending = latestExecutionRun?.status == 'pending'
  const executionRoundLabel = latestExecutionRun ? getRunRoundLabel(latestExecutionRun) : ''
  const verifyRoundLabel = displayedVerifyRun ? getRunRoundLabel(displayedVerifyRun) : ''
  const latestExecutionOptimizationIssues = latestExecutionRun?.issues?.length
    ? latestExecutionRun.issues
    : latestExecutionSourceVerifyRun?.issues ?? []
  const peStatusHint = backendExecutionRunning
    ? '本轮修改后的 PE 已实时上屏，系统正在按这版 PE 生成最新产物。'
    : waitingForVerifyToFinish
    ? '当前仍在做模型质检，只有本轮质检未通过后，系统才会开始重写 PE。'
    : outputPending
      ? '系统已根据最新质检结论生成下一轮强化版 PE，等待新产物返回。'
      : '这里展示当前真正参与生成的最新 PE。'
  const flowBannerText = liveSession?.state == 'running'
    ? `${liveActionLabelMap[liveSession.action]} 正在进行，页面会持续上屏最新 PE、产物和质检结果。`
    : backendExecutionRunning
      ? `当前轮 PE 已实时上屏，系统正在基于这版 PE 生成最新产物${executionRoundLabel ? `，当前为${executionRoundLabel}` : ''}。`
      : backendVerificationRunning
      ? latestExecutionRun?.stage == 'iteration'
        ? `上一轮 PE 重写已完成，系统正在执行${verifyRoundLabel || '当前轮次'}模型质检；质检结论返回后会立即上屏。`
        : `模型质检已启动，系统正在后台执行${verifyRoundLabel || '当前轮次'}校验；质检通过前不会开始自动重写 PE。`
      : backendAutoIterating
        ? `上一轮模型质检结论已出，系统正在根据质检结论强化 PE${executionRoundLabel ? `，当前为${executionRoundLabel}` : ''}。`
        : '工作台保持自动刷新，会区分展示“模型质检中”和“正在重写 PE”两种状态。'

  return (
    <div className="min-h-screen bg-[linear-gradient(180deg,#02040a_0%,#04070f_40%,#070c16_100%)] text-slate-100">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute left-[-14%] top-[10%] h-[32rem] w-[32rem] rounded-full bg-cyan-500/8 blur-[140px]" />
        <div className="absolute right-[-10%] top-[20%] h-[28rem] w-[28rem] rounded-full bg-slate-400/6 blur-[150px]" />
      </div>
      <div className="relative mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <header className={`mb-6 rounded-[30px] p-6 ${bentoShellClassName}`}>
          <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
            <div className="space-y-3">
              <Link to="/" className="inline-flex w-fit items-center rounded-full bg-white/[0.05] px-3 py-1 text-xs text-slate-300">返回任务总览</Link>
              <div>
                <h1 className="text-3xl font-semibold text-white">{task.title}</h1>
                <p className="mt-2 text-sm text-slate-400">{task.latestSummary}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className={`rounded-full px-3 py-1 ${getToneClass(displayStatusMeta.tone)}`}>{displayStatusMeta.label}</span>
                <span className="rounded-full bg-white/[0.06] px-3 py-1 text-slate-300">开发模型：{task.developModel}</span>
                <span className="rounded-full bg-white/[0.06] px-3 py-1 text-slate-300">校验模型：{task.verifyModel}</span>
                <span className="rounded-full bg-white/[0.06] px-3 py-1 text-slate-300">产物模型：{FIXED_TEST_OUTPUT_MODEL}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={() => void handleRunAction('execute')} disabled={Boolean(activeRunAction) || task.status == 'running' || task.status == 'iterating'} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-cyan-500/90 px-4 py-3 text-sm font-medium text-white transition hover:bg-cyan-400 disabled:opacity-60">
                {activeRunAction == 'execute' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                {activeRunAction == 'execute' ? '执行中' : '发起执行'}
              </button>
              {canStopActiveFlow ? (
                <button type="button" onClick={handleStopIteration} disabled={Boolean(activeRunAction) || stoppingIteration} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-amber-400/12 px-4 py-3 text-sm text-amber-100 transition hover:bg-amber-400/18 disabled:cursor-not-allowed disabled:opacity-60">
                  {stoppingIteration ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <PauseCircle className="h-4 w-4" />}
                  {stoppingIteration ? '结束中' : '结束当前流程'}
                </button>
              ) : null}
              <button type="button" onClick={() => void handleRunAction('modelVerify')} disabled={Boolean(activeRunAction) || !latestExecutionRun || latestExecutionRun.status != 'completed' || task.status == 'running' || task.status == 'iterating'} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-cyan-400/10 px-4 py-3 text-sm text-cyan-100 transition hover:bg-cyan-400/16 disabled:cursor-not-allowed disabled:opacity-60">
                {activeRunAction == 'modelVerify' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                {activeRunAction == 'modelVerify' ? '质检中' : '开始模型质检'}
              </button>
              {canManualApprove ? (
                <button type="button" onClick={() => void handleRunAction('pass')} disabled={Boolean(activeRunAction)} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-emerald-400/12 px-4 py-3 text-sm text-emerald-100 transition hover:bg-emerald-400/20 disabled:cursor-not-allowed disabled:opacity-60">
                  {activeRunAction == 'pass' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  {activeRunAction == 'pass' ? '结束中' : '结束任务'}
                </button>
              ) : null}
            </div>
          </div>
        </header>

        {errorMessage ? <div className="mb-4 rounded-2xl bg-rose-400/10 px-4 py-3 text-sm text-rose-100">{errorMessage}</div> : null}

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-3 text-sm text-slate-200">
          <div className="flex items-center gap-2">
            {liveSession?.state == 'running' || backendExecutionRunning || backendVerificationRunning || backendAutoIterating
              ? <LoaderCircle className="h-4 w-4 animate-spin text-cyan-300" />
              : <CheckCircle2 className="h-4 w-4 text-emerald-300" />}
            {flowBannerText}
          </div>
          <div className="text-xs text-slate-400">
            {refreshing
              ? '正在同步最新状态...'
              : `最近更新时间：${formatDateTime(statusTimestamp)}`}
          </div>
        </div>

        <section className={`mb-4 p-4 ${bentoCardClassName}`}>
          <div className="grid gap-4 xl:grid-cols-[1.3fr_0.7fr]">
            <article className={`p-4 ${bentoInnerCardClassName}`}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="text-sm font-medium text-white">测试用例内容</div>
                <span className="rounded-full bg-white/[0.06] px-3 py-1 text-xs text-slate-300">实时参与执行与质检</span>
              </div>
              <pre className="max-h-44 overflow-auto whitespace-pre-wrap rounded-[18px] bg-black/10 p-4 text-xs leading-6 text-slate-200">
                {task.testConditions || '当前未填写测试用例内容。'}
              </pre>
            </article>
            <article className={`p-4 ${bentoInnerCardClassName}`}>
              <div className="mb-3 text-sm font-medium text-white">测试图片</div>
              {task.testImages.length ? (
                <div className="grid grid-cols-2 gap-3">
                  {task.testImages.slice(0, 4).map((image, index) => (
                    <div key={`${index}-${image.slice(0, 24)}`} className="overflow-hidden rounded-[18px] bg-black/10">
                      <img src={image} alt={`测试图 ${index + 1}`} className="h-20 w-full object-cover" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex h-[112px] items-center justify-center rounded-[18px] bg-black/10 px-4 text-sm text-slate-500">
                  当前没有测试图片。
                </div>
              )}
            </article>
          </div>
        </section>

        <section className={`p-5 ${bentoCardClassName}`}>
          <div className="grid gap-5 xl:grid-cols-3">
            <article className={`min-h-[620px] p-4 ${bentoInnerCardClassName}`}>
              <div className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
                <Bot className="h-4 w-4 text-cyan-300" />
                最新 PE
              </div>
              <div className="mb-3 flex flex-wrap gap-2 text-xs text-slate-400">
                <span className="rounded-full bg-white/[0.06] px-3 py-1">执行模型：{task.developModel}</span>
                {latestExecutionRun ? <span className="rounded-full bg-white/[0.06] px-3 py-1">{formatDateTime(latestExecutionRun.createdAt)}</span> : null}
                {latestExecutionRun ? <span className="rounded-full bg-white/[0.06] px-3 py-1">{getRunStageLabel(latestExecutionRun.stage)}</span> : null}
                {latestExecutionRunStatus ? <span className={`rounded-full px-3 py-1 ${getToneClass(latestExecutionRunStatus.tone)}`}>{latestExecutionRunStatus.label}</span> : null}
                {backendExecutionRunning ? <span className="rounded-full bg-cyan-400/10 px-3 py-1 text-cyan-100">本轮 PE 已实时上屏</span> : null}
              </div>
              <div className="mb-3 rounded-[18px] border border-white/[0.05] bg-white/[0.03] px-3 py-2 text-xs leading-5 text-slate-300">
                {peStatusHint}
              </div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <div className="text-xs font-medium tracking-[0.16em] text-slate-400 uppercase">当前执行 PE 正文</div>
                <span className="rounded-full bg-white/[0.06] px-3 py-1 text-[11px] text-slate-300">按最新约束生成</span>
              </div>
              <pre className="h-[520px] overflow-auto whitespace-pre-wrap rounded-[20px] border border-white/[0.04] bg-black/10 p-4 text-xs leading-6 text-slate-200">{currentPE}</pre>
            </article>

            <article className={`min-h-[620px] p-4 ${bentoInnerCardClassName}`}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-medium text-white">
                  <Eye className="h-4 w-4 text-emerald-300" />
                  最新模型产物
                </div>
                {latestExecutionRun ? (
                  <span className="rounded-full bg-white/[0.06] px-3 py-1 text-xs text-slate-300">
                    {getRunStageLabel(latestExecutionRun.stage)}
                  </span>
                ) : null}
              </div>
              <div className="mb-3 flex flex-wrap gap-2 text-xs text-slate-400">
                <span className="rounded-full bg-white/[0.06] px-3 py-1">产物模型：{FIXED_TEST_OUTPUT_MODEL}</span>
                {latestExecutionRun ? <span className="rounded-full bg-white/[0.06] px-3 py-1">{formatDateTime(latestExecutionRun.createdAt)}</span> : null}
                {executionRoundLabel ? <span className="rounded-full bg-cyan-400/10 px-3 py-1 text-cyan-100">{executionRoundLabel}</span> : null}
                {backendExecutionRunning || outputPending ? <span className="rounded-full bg-cyan-400/10 px-3 py-1 text-cyan-100">正在生成新产物</span> : null}
              </div>
              <pre className="h-[520px] overflow-auto whitespace-pre-wrap rounded-[20px] bg-black/10 p-4 text-xs leading-6 text-slate-200">{currentOutput}</pre>
              {latestExecutionRun ? (
                <Link to={`/tasks/${taskId}/result/${latestExecutionRun.id}`} className="mt-3 inline-flex items-center rounded-full bg-cyan-400/10 px-3 py-2 text-xs font-medium text-cyan-100 transition hover:bg-cyan-400/18">
                  查看完整结果
                </Link>
              ) : null}
            </article>

            <article className={`min-h-[620px] p-4 ${bentoInnerCardClassName}`}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-medium text-white">
                  <CheckCircle2 className="h-4 w-4 text-cyan-300" />
                  最新模型质检结果
                </div>
                {verificationMeta ? (
                  <span className={`rounded-full px-3 py-1 text-xs ${getToneClass(verificationMeta.tone)}`}>
                    {verificationMeta.label}
                  </span>
                ) : null}
              </div>
              <div className="mb-3 flex flex-wrap gap-2 text-xs text-slate-400">
                <span className="rounded-full bg-white/[0.06] px-3 py-1">校验模型：{task.verifyModel}</span>
                {displayedVerifyRun ? <span className="rounded-full bg-white/[0.06] px-3 py-1">{formatDateTime(displayedVerifyRun.createdAt)}</span> : null}
                {verifyRoundLabel ? <span className="rounded-full bg-cyan-400/10 px-3 py-1 text-cyan-100">{verifyRoundLabel}</span> : null}
                {backendVerificationRunning ? <span className="rounded-full bg-cyan-400/10 px-3 py-1 text-cyan-100">模型质检中</span> : null}
                {backendAutoIterating && latestVerifyFailed ? <span className="rounded-full bg-amber-400/10 px-3 py-1 text-amber-100">质检已结束，正在重写 PE</span> : null}
                {canManualApprove ? <span className="rounded-full bg-emerald-400/12 px-3 py-1 text-emerald-100">模型校验已通过</span> : null}
                {showingPreviousVerifyResult ? <span className="rounded-full bg-white/[0.06] px-3 py-1 text-slate-300">先展示最近一次质检</span> : null}
              </div>
              {showingPreviousVerifyResult ? (
                <div className="mb-3 rounded-[18px] border border-white/[0.06] bg-white/[0.03] px-4 py-3 text-xs leading-5 text-slate-300">
                  当前最新产物的质检还没返回，顶部先展示最近一次已完成的质检结果，避免这里只显示空白。
                </div>
              ) : null}
              {latestIssues.length ? (
                <div className="mb-3 rounded-[20px] bg-rose-400/8 px-4 py-3">
                  <div className="mb-2 text-xs font-medium tracking-[0.18em] text-rose-200 uppercase">当前未通过原因</div>
                  <div className="space-y-2 text-sm leading-6 text-rose-100">
                    {latestIssues.map((issue, index) => (
                      <p key={`${index}-${issue}`}>{index + 1}. {issue}</p>
                    ))}
                  </div>
                </div>
              ) : null}
              {latestVerifyFailed && latestExecutionOptimizationIssues.length ? (
                <div className="mb-3 rounded-[22px] border border-white/[0.07] bg-[linear-gradient(180deg,rgba(10,18,30,0.96),rgba(6,10,20,0.96))] px-4 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="mt-0.5 h-4 w-4 text-slate-200" />
                      <div>
                        <div className="text-xs font-medium tracking-[0.18em] text-slate-100 uppercase">本轮必须修正</div>
                        <p className="mt-1 text-xs leading-5 text-slate-400">这些问题会被抽象成下一轮 PE 的补强约束；未解决时，本轮结果仍会继续被判失败。</p>
                      </div>
                    </div>
                    <span className="rounded-full bg-white/[0.06] px-3 py-1 text-[11px] text-slate-300">强约束</span>
                  </div>
                  <div className="space-y-2 text-sm leading-6 text-slate-100">
                    {latestExecutionOptimizationIssues.map((issue, index) => (
                      <p key={`${latestExecutionRun?.id || 'latest'}-optimization-${index}-${issue}`} className="rounded-2xl border border-white/[0.05] bg-black/10 px-3 py-2">
                        <span className="mr-2 text-slate-400">{index + 1}.</span>
                        {issue}
                      </p>
                    ))}
                  </div>
                </div>
              ) : null}
              <pre className="h-[400px] overflow-auto whitespace-pre-wrap rounded-[20px] bg-black/10 p-4 text-xs leading-6 text-slate-200">{verificationContent}</pre>
              {liveSession?.errorMessage ? <p className="mt-3 text-sm text-rose-200">{liveSession.errorMessage}</p> : null}
            </article>
          </div>
        </section>

        <section className={`mt-4 p-5 ${bentoCardClassName}`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">每一轮模型质检</h2>
              <p className="mt-1 text-sm text-slate-400">这里单独保留每轮质检结论，方便直接查看每一轮为什么通过、为什么没通过，以及系统如何据此补强下一轮 PE。</p>
            </div>
            <span className="rounded-full bg-white/[0.06] px-3 py-1 text-xs text-slate-300">共 {verificationTimeline.length} 轮质检记录</span>
          </div>

          <div className="space-y-4">
            {verificationTimeline.length ? verificationTimeline.map((verifyRun) => {
              const verifyMeta = getVerdictPresentation(verifyRun.verdict)
              const relatedExecutionRun = detail.runs.find((run) => run.id == verifyRun.sourceRunId) ?? null
              const verifyIssues = verifyRun.issues ?? []

              return (
                <article key={verifyRun.id} className={`p-4 ${bentoInnerCardClassName}`}>
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                      <span className="rounded-full bg-cyan-400/10 px-3 py-1 text-cyan-100">
                        {getRunRoundLabel(verifyRun) || '模型质检'}
                      </span>
                      <span className="rounded-full bg-white/[0.06] px-3 py-1">{formatDateTime(verifyRun.createdAt)}</span>
                      <span className={`rounded-full px-3 py-1 ${getToneClass(verifyMeta.tone)}`}>质检{verifyMeta.label}</span>
                      <span className={`rounded-full px-3 py-1 ${getToneClass(getRunStatusPresentation(verifyRun.status).tone)}`}>
                        {getRunStatusPresentation(verifyRun.status).label}
                      </span>
                    </div>
                    {relatedExecutionRun ? (
                      <Link to={`/tasks/${taskId}/result/${relatedExecutionRun.id}`} className="rounded-full bg-cyan-400/10 px-3 py-2 text-xs font-medium text-cyan-100 transition hover:bg-cyan-400/18">
                        查看对应产物
                      </Link>
                    ) : null}
                  </div>

                  {relatedExecutionRun ? (
                    <div className="mb-3 flex flex-wrap gap-2 text-xs text-slate-400">
                      <span className="rounded-full bg-white/[0.06] px-3 py-1">{getRunStageLabel(relatedExecutionRun.stage)}</span>
                      {getRunRoundLabel(relatedExecutionRun) ? <span className="rounded-full bg-white/[0.06] px-3 py-1">{getRunRoundLabel(relatedExecutionRun)}</span> : null}
                    </div>
                  ) : null}

                  {verifyIssues.length ? (
                    <div className="mb-3 rounded-[18px] bg-rose-400/8 px-3 py-3">
                      <div className="mb-2 text-xs font-medium text-rose-200">本轮未通过原因</div>
                      <div className="space-y-2 text-sm leading-6 text-rose-100">
                        {verifyIssues.map((issue, index) => (
                          <p key={`${verifyRun.id}-${index}-${issue}`}>{index + 1}. {issue}</p>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <pre className="max-h-[260px] overflow-auto whitespace-pre-wrap rounded-[18px] bg-black/10 p-4 text-xs leading-6 text-slate-200">
                    {verifyRun.output?.trim() || '本轮质检结果暂未返回。'}
                  </pre>
                </article>
              )
            }) : (
              <div className="rounded-[20px] border border-white/[0.06] bg-black/10 px-4 py-6 text-sm text-slate-400">
                当前还没有模型质检记录，先发起执行，再点击“开始模型质检”即可看到每一轮质检结果。
              </div>
            )}
          </div>
        </section>

        <section className={`mt-4 p-5 ${bentoCardClassName}`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">每一轮实时上屏</h2>
              <p className="mt-1 text-sm text-slate-400">每一轮执行都会直接展示本轮 PE、本轮模型产物和对应质检结果，不再等模型判对后才显示。</p>
            </div>
            <span className="rounded-full bg-white/[0.06] px-3 py-1 text-xs text-slate-300">共 {executionTimeline.length} 轮执行记录</span>
          </div>

          <div className="space-y-4">
            {executionTimeline.map(({ executionRun, verifyRun }) => {
              const timelineVerifyMeta = verifyRun ? getVerdictPresentation(verifyRun.verdict) : null
              const timelineIssues = verifyRun?.issues ?? []
              const timelineVerificationContent = verifyRun?.output?.trim()
                ? getVerificationDisplayContent(verifyRun.output.trim(), timelineIssues)
                : executionRun.status == 'pending'
                  ? '该轮正在执行中，待产物生成完成后会进入对应质检。'
                  : '该轮尚未启动质检。'
              const timelineRunStatus = getRunStatusPresentation(executionRun.status)

              return (
                <article key={executionRun.id} className={`p-4 ${bentoInnerCardClassName}`}>
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                      <span className="rounded-full bg-cyan-400/10 px-3 py-1 text-cyan-100">
                        {getRunRoundLabel(executionRun) || getRunStageLabel(executionRun.stage)}
                      </span>
                      <span className="rounded-full bg-white/[0.06] px-3 py-1">{formatDateTime(executionRun.createdAt)}</span>
                      <span className="rounded-full bg-white/[0.06] px-3 py-1">{getRunStageLabel(executionRun.stage)}</span>
                      <span className={`rounded-full px-3 py-1 ${getToneClass(timelineRunStatus.tone)}`}>{timelineRunStatus.label}</span>
                      {timelineVerifyMeta
                        ? <span className={`rounded-full px-3 py-1 ${getToneClass(timelineVerifyMeta.tone)}`}>质检{timelineVerifyMeta.label}</span>
                        : null}
                    </div>
                    <div className="text-xs text-slate-500">
                      {executionRun.stage == 'prototype' ? '首轮执行' : '自动或手动迭代'}
                    </div>
                  </div>

                  <div className="grid gap-4 xl:grid-cols-3">
                    <section className="rounded-[20px] border border-white/[0.05] bg-black/10 p-4">
                      <div className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
                        <Bot className="h-4 w-4 text-cyan-300" />
                        本轮 PE
                      </div>
                      <pre className="max-h-[340px] overflow-auto whitespace-pre-wrap text-xs leading-6 text-slate-200">
                        {resolveExecutionPromptForDisplay(task, executionRun.prompt)}
                      </pre>
                    </section>

                    <section className="rounded-[20px] border border-white/[0.05] bg-black/10 p-4">
                      <div className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
                        <Eye className="h-4 w-4 text-emerald-300" />
                        本轮模型产物
                      </div>
                      <pre className="max-h-[340px] overflow-auto whitespace-pre-wrap text-xs leading-6 text-slate-200">
                        {getExecutionRunDisplayOutput(executionRun)}
                      </pre>
                      <Link to={`/tasks/${taskId}/result/${executionRun.id}`} className="mt-3 inline-flex items-center rounded-full bg-cyan-400/10 px-3 py-2 text-xs font-medium text-cyan-100 transition hover:bg-cyan-400/18">
                        查看本轮完整结果
                      </Link>
                    </section>

                    <section className="rounded-[20px] border border-white/[0.05] bg-black/10 p-4">
                      <div className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
                        <CheckCircle2 className="h-4 w-4 text-cyan-300" />
                        本轮质检结果
                      </div>
                      {timelineIssues.length ? (
                        <div className="mb-3 rounded-[18px] bg-rose-400/8 px-3 py-3">
                          <div className="mb-2 text-xs font-medium text-rose-200">未通过原因</div>
                          <div className="space-y-2 text-sm leading-6 text-rose-100">
                            {timelineIssues.map((issue, index) => (
                              <p key={`${executionRun.id}-${index}-${issue}`}>{index + 1}. {issue}</p>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      <pre className="max-h-[340px] overflow-auto whitespace-pre-wrap text-xs leading-6 text-slate-200">
                        {timelineVerificationContent}
                      </pre>
                    </section>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
