import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { taskApi } from '@/lib/api'
import { bentoCardClassName, bentoInnerCardClassName, bentoShellClassName, getToneClass } from '@/lib/bento-ui'
import type { TaskItem, TaskRun } from '@/types/task'
import { resolveExecutionPromptForDisplay } from '@/utils/prompt-template'
import { formatDateTime, getRunRoundLabel, getRunStageLabel, getRunStatusPresentation, getTaskStatusPresentation, getVerdictPresentation } from '@/utils/task'

interface ResultState {
  task: TaskItem
  run: TaskRun
  runs: TaskRun[]
}

export default function ResultDetailPage() {
  const { taskId = '', runId = '' } = useParams()
  const [payload, setPayload] = useState<ResultState | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const requestInFlightRef = useRef(false)

  const loadPayload = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false

    if (silent && requestInFlightRef.current) {
      return
    }

    requestInFlightRef.current = true

    if (!silent) {
      setLoading(true)
      setErrorMessage('')
    }

    try {
      const [taskDetail, runDetail] = await Promise.all([
        taskApi.getTaskDetail(taskId),
        taskApi.getTaskRun(taskId, runId),
      ])

      setPayload({
        task: taskDetail.task,
        run: runDetail.run,
        runs: taskDetail.runs,
      })
    } catch (error) {
      if (!silent) {
        setErrorMessage(error instanceof Error ? error.message : '结果详情加载失败')
      }
    } finally {
      requestInFlightRef.current = false
      if (!silent) {
        setLoading(false)
      }
    }
  }, [runId, taskId])

  useEffect(() => {
    void loadPayload()
  }, [loadPayload])

  useEffect(() => {
    if (!payload || (payload.run.status != 'pending' && payload.task.status != 'running' && payload.task.status != 'iterating')) {
      return
    }

    let cancelled = false
    let timer = 0

    const scheduleRefresh = () => {
      const hidden = document.visibilityState == 'hidden'
      const delay = hidden ? 6_000 : 1_500

      timer = window.setTimeout(async () => {
        await loadPayload({ silent: true })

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
  }, [loadPayload, payload])

  const taskStatus = payload ? getTaskStatusPresentation(payload.task.status) : null
  const runStatusMeta = payload ? getRunStatusPresentation(payload.run.status) : null
  const verdictMeta = payload ? getVerdictPresentation(payload.run.verdict) : null
  const contextExecutionRun = useMemo(() => {
    if (!payload) {
      return null
    }

    if (payload.run.stage == 'verify') {
      return payload.runs.find((run) => run.id == payload.run.sourceRunId) ?? null
    }

    return payload.run
  }, [payload])
  const contextVerifyRun = useMemo(() => {
    if (!payload || !contextExecutionRun) {
      return null
    }

    if (payload.run.stage == 'verify') {
      return payload.run
    }

    return payload.runs.find((run) => run.stage == 'verify' && run.sourceRunId == contextExecutionRun.id) ?? null
  }, [contextExecutionRun, payload])
  const contextIssues = contextVerifyRun?.issues ?? []
  const contextVerificationText = !payload
    ? ''
    : contextVerifyRun
      ? contextVerifyRun.output
      : contextExecutionRun?.status == 'pending'
        ? '该轮模型产物仍在生成，质检会在产物返回后自动启动。'
        : '该轮尚未启动质检。'
  const outputTitle = payload?.run.stage == 'verify' ? '质检输出' : '模型产物'

  if (loading) {
    return <div className="min-h-screen bg-slate-950" />
  }

  if (!payload) {
    return (
      <div className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100">
        <p className="mb-3 text-sm text-rose-200">{errorMessage || '没有找到对应的执行记录。'}</p>
        <Link to="/" className="text-sm text-sky-200">返回任务总览</Link>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[linear-gradient(180deg,#02040a_0%,#04070f_40%,#070c16_100%)] text-slate-100">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute left-[-14%] top-[10%] h-[32rem] w-[32rem] rounded-full bg-cyan-500/8 blur-[140px]" />
        <div className="absolute right-[-10%] top-[20%] h-[28rem] w-[28rem] rounded-full bg-slate-400/6 blur-[150px]" />
      </div>
      <div className="relative mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <header className={`mb-8 flex flex-col gap-6 rounded-[30px] p-6 lg:flex-row lg:items-end lg:justify-between ${bentoShellClassName}`}>
          <div className="space-y-3">
            <Link to="/" className="inline-flex w-fit items-center rounded-full bg-white/[0.05] px-3 py-1 text-xs text-slate-300">返回任务总览</Link>
            <h1 className="text-3xl font-semibold text-white">{payload.task.title} · 结果详情</h1>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link to={`/tasks/${payload.task.id}`} className="rounded-2xl bg-cyan-50 px-4 py-3 text-sm font-medium text-slate-950 transition hover:bg-white">
              返回工作台
            </Link>
          </div>
        </header>

        {errorMessage ? <div className="mb-6 rounded-2xl bg-rose-400/10 px-4 py-3 text-sm text-rose-100">{errorMessage}</div> : null}

        <section className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
          <div className="space-y-6">
            <div className={`p-5 ${bentoCardClassName}`}>
              <div className="mb-4">
                <h2 className="text-lg font-semibold text-white">运行信息</h2>
              </div>
              <div className="space-y-4">
                <div className="flex flex-wrap gap-3">
                  <span className={`rounded-full px-3 py-1 text-xs ${getToneClass(runStatusMeta.tone)}`}>
                    {runStatusMeta.label}
                  </span>
                  <span className={`rounded-full px-3 py-1 text-xs ${getToneClass(taskStatus.tone)}`}>
                    任务{taskStatus.label}
                  </span>
                  {payload.run.stage == 'verify' ? (
                    <span className={`rounded-full px-3 py-1 text-xs ${getToneClass(verdictMeta.tone)}`}>
                      质检{verdictMeta.label}
                    </span>
                  ) : null}
                </div>
                <div className={`p-4 ${bentoInnerCardClassName}`}>
                  <div className="text-sm text-slate-400">执行阶段</div>
                  <div className="mt-2 text-base text-white">
                    {getRunStageLabel(payload.run.stage)}
                    {getRunRoundLabel(payload.run) ? ` · ${getRunRoundLabel(payload.run)}` : ''}
                  </div>
                </div>
                <div className={`p-4 ${bentoInnerCardClassName}`}>
                  <div className="text-sm text-slate-400">生成时间</div>
                  <div className="mt-2 text-base text-white">{formatDateTime(payload.run.createdAt)}</div>
                </div>
                {payload.run.sourceRunId ? (
                  <div className={`p-4 ${bentoInnerCardClassName}`}>
                    <div className="text-sm text-slate-400">关联来源</div>
                    <div className="mt-2 text-sm break-all text-white">{payload.run.sourceRunId}</div>
                  </div>
                ) : null}
                <div className={`p-4 ${bentoInnerCardClassName}`}>
                  <div className="text-sm text-slate-400">备注说明</div>
                  <p className="mt-2 text-sm leading-6 text-slate-200">{payload.run.notes}</p>
                </div>
              </div>
            </div>
          </div>

          <div className={`p-5 ${bentoCardClassName}`}>
            <div className="mb-4">
              <h2 className="text-lg font-semibold text-white">{outputTitle}</h2>
            </div>
            <pre className={`max-h-[520px] overflow-auto whitespace-pre-wrap p-5 text-sm leading-7 text-slate-200 ${bentoInnerCardClassName}`}>{payload.run.output}</pre>
          </div>
        </section>

        <section className={`mt-6 p-5 ${bentoCardClassName}`}>
          <div className="mb-4">
            <h2 className="text-lg font-semibold text-white">本轮上下文</h2>
          </div>
          <div className="grid gap-5 xl:grid-cols-3">
            <article className={`p-4 ${bentoInnerCardClassName}`}>
              <div className="mb-3 text-sm font-medium text-white">本轮 PE</div>
              <pre className="max-h-[360px] overflow-auto whitespace-pre-wrap text-xs leading-6 text-slate-200">
                {contextExecutionRun ? resolveExecutionPromptForDisplay(payload.task, contextExecutionRun.prompt) : '该轮没有可展示的 PE 模板。'}
              </pre>
            </article>
            <article className={`p-4 ${bentoInnerCardClassName}`}>
              <div className="mb-3 text-sm font-medium text-white">本轮模型产物</div>
              <pre className="max-h-[360px] overflow-auto whitespace-pre-wrap text-xs leading-6 text-slate-200">
                {contextExecutionRun?.output?.trim() || '该轮产物暂未返回。'}
              </pre>
            </article>
            <article className={`p-4 ${bentoInnerCardClassName}`}>
              <div className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
                本轮质检结果
                {contextVerifyRun ? (
                  <span className={`rounded-full px-2.5 py-1 text-[10px] ${getToneClass(getVerdictPresentation(contextVerifyRun.verdict).tone)}`}>
                    {getVerdictPresentation(contextVerifyRun.verdict).label}
                  </span>
                ) : null}
              </div>
              {contextIssues.length ? (
                <div className="mb-3 rounded-[18px] bg-rose-400/8 px-3 py-3 text-sm leading-6 text-rose-100">
                  {contextIssues.map((issue, index) => (
                    <p key={`${contextVerifyRun?.id || 'verify'}-${index}-${issue}`}>{index + 1}. {issue}</p>
                  ))}
                </div>
              ) : null}
              <pre className="max-h-[360px] overflow-auto whitespace-pre-wrap text-xs leading-6 text-slate-200">
                {contextVerificationText}
              </pre>
            </article>
          </div>
        </section>

        <section className={`mt-6 p-5 ${bentoCardClassName}`}>
          <div className="mb-4">
            <h2 className="text-lg font-semibold text-white">同任务记录</h2>
          </div>
          <div className="space-y-4">
            {payload.runs.map((run) => (
              <article key={run.id} className={`p-4 ${bentoInnerCardClassName}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-sm font-medium text-white">{getRunStageLabel(run.stage)}</div>
                    <div className="text-xs text-slate-500">{formatDateTime(run.createdAt)}</div>
                  </div>
                  <Link to={`/tasks/${taskId}/result/${run.id}`} className="rounded-full bg-white/[0.08] px-3 py-2 text-xs font-medium text-slate-100 transition hover:bg-white/[0.12]">
                    打开结果
                  </Link>
                </div>
                <p className="mt-3 text-sm leading-6 text-slate-300">{run.notes}</p>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
