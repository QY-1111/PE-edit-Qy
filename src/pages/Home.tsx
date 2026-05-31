import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, FolderKanban, Maximize2, PauseCircle, Plus, RefreshCcw, Search, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { TaskComposer } from '@/components/TaskComposer'
import { taskApi } from '@/lib/api'
import { bentoCardClassName, bentoFieldClassName, bentoInnerCardClassName, bentoShellClassName, getToneClass } from '@/lib/bento-ui'
import { useTaskFilters } from '@/hooks/useTaskFilters'
import type { CreateTaskPayload, TaskItem } from '@/types/task'
import { formatDateTime, getTaskMetrics, getTaskStatusPresentation } from '@/utils/task'

const defaultTask: CreateTaskPayload = {
  title: '',
  description: '',
  owner: '产品组',
  priority: 'medium',
  developModel: 'gemini-3.1-pro-preview',
  verifyModel: 'gemini-3.1-pro-preview',
  expectation: '',
  testConditions: '',
  testImages: [],
}

export default function Home() {
  const { search, status, setSearch, setStatus, reset } = useTaskFilters()
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [formState, setFormState] = useState<CreateTaskPayload>(defaultTask)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [summaryPreviewOpen, setSummaryPreviewOpen] = useState(false)
  const [deleteConfirmTask, setDeleteConfirmTask] = useState<TaskItem | null>(null)
  const [pendingActionTaskId, setPendingActionTaskId] = useState<string | null>(null)
  const [pendingActionType, setPendingActionType] = useState<'delete' | 'stop-iteration' | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState('')
  const requestInFlightRef = useRef(false)

  const loadTasks = useCallback(async (options?: { silent?: boolean }) => {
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
      const data = await taskApi.getTasks({ search, status })
      setTasks(data)
      setLastSyncedAt(new Date().toISOString())
    } catch (error) {
      if (!silent) {
        setErrorMessage(error instanceof Error ? error.message : '任务加载失败')
      }
    } finally {
      requestInFlightRef.current = false
      if (!silent) {
        setLoading(false)
      }
    }
  }, [search, status])

  useEffect(() => {
    void loadTasks()
  }, [loadTasks])

  useEffect(() => {
    let cancelled = false
    let timer = 0

    if (deleteConfirmTask) {
      return () => {
        window.clearTimeout(timer)
      }
    }

    const scheduleRefresh = () => {
      const hasBusyTask = tasks.some((task) => task.status == 'running' || task.status == 'iterating')
      const hidden = document.visibilityState == 'hidden'
      const delay = hidden ? 8_000 : hasBusyTask ? 1_500 : 3_000

      timer = window.setTimeout(async () => {
        await loadTasks({ silent: true })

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
  }, [deleteConfirmTask, loadTasks, tasks])

  useEffect(() => {
    if (!tasks.length) {
      setSelectedTaskId(null)
      return
    }

    setSelectedTaskId((current) => {
      if (current && tasks.some((task) => task.id == current)) {
        return current
      }

      return tasks[0].id
    })
  }, [tasks])

  useEffect(() => {
    setSummaryPreviewOpen(false)
  }, [selectedTaskId])

  const metrics = useMemo(() => getTaskMetrics(tasks), [tasks])
  const focusTask = tasks.find((task) => task.id == selectedTaskId) ?? tasks[0]
  const focusStatusMeta = focusTask ? getTaskStatusPresentation(focusTask.status) : null

  async function handleCreateTask() {
    setSaving(true)

    try {
      await taskApi.createTask(formState)
      setFormState(defaultTask)
      setDialogOpen(false)
      await loadTasks()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '任务创建失败')
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteTask(task: TaskItem) {
    setDeleteConfirmTask(task)
  }

  async function confirmDeleteTask() {
    if (!deleteConfirmTask) {
      return
    }

    const task = deleteConfirmTask

    setPendingActionTaskId(task.id)
    setPendingActionType('delete')

    try {
      await taskApi.deleteTask(task.id)
      setDeleteConfirmTask(null)
      if (selectedTaskId == task.id) {
        setSelectedTaskId(null)
      }
      await loadTasks()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '任务删除失败')
    } finally {
      setPendingActionTaskId(null)
      setPendingActionType(null)
    }
  }

  async function handleStopIteration(task: TaskItem) {
    const confirmed = window.confirm(`确认关闭任务“${task.title}”的自动迭代吗？关闭后任务会停止自动重写 PE。`)

    if (!confirmed) {
      return
    }

    setPendingActionTaskId(task.id)
    setPendingActionType('stop-iteration')

    try {
      await taskApi.stopTaskIteration(task.id)
      await loadTasks()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '关闭迭代失败')
    } finally {
      setPendingActionTaskId(null)
      setPendingActionType(null)
    }
  }

  const summaryText = focusTask
    ? [focusTask.description?.trim(), focusTask.expectation?.trim()].filter(Boolean).join('\n\n')
    : ''
  const focusTaskRequirement = focusTask?.expectation?.trim() || '当前没有任务要求内容。'
  const focusTaskTestData = focusTask?.testConditions?.trim() || '当前没有测试数据内容。'
  const latestVerifyHint = focusTask?.latestSummary || '首页保持自动刷新，工作中任务会更快上屏。'

  return (
    <div className="min-h-screen overflow-hidden bg-[linear-gradient(180deg,#02040a_0%,#04070f_40%,#070c16_100%)] text-slate-100">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute left-[-14%] top-[10%] h-[32rem] w-[32rem] rounded-full bg-cyan-500/8 blur-[140px]" />
        <div className="absolute right-[-10%] top-[20%] h-[28rem] w-[28rem] rounded-full bg-slate-400/6 blur-[150px]" />
        <div className="absolute bottom-[-18%] left-[20%] h-[24rem] w-[24rem] rounded-full bg-cyan-200/4 blur-[150px]" />
        <div className="absolute left-[-6%] top-[18%] h-[70rem] w-24 rotate-[20deg] bg-[linear-gradient(180deg,rgba(255,255,255,0),rgba(103,232,249,0.18),rgba(255,255,255,0))] opacity-45 blur-3xl" />
      </div>

      <div className="relative mx-auto flex min-h-screen w-full max-w-[1560px] flex-col px-5 py-6 sm:px-6 lg:px-8">
        <header className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-[30px] font-semibold tracking-tight text-white">任务总览</h1>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void loadTasks()}
              className="inline-flex items-center gap-2 rounded-[20px] bg-white/[0.05] px-4 py-3 text-sm text-slate-200 transition hover:bg-white/[0.08]"
            >
              <RefreshCcw className="h-4 w-4" />
              刷新
            </button>
            <button
              type="button"
              onClick={() => setDialogOpen(true)}
              className="inline-flex items-center gap-2 rounded-[20px] bg-cyan-50 px-4 py-3 text-sm font-medium text-slate-950 transition hover:bg-white"
            >
              <Plus className="h-4 w-4" />
              新建任务
            </button>
          </div>
        </header>

        <main className="grid gap-5 xl:grid-cols-[300px_minmax(0,1fr)]">
          <aside className={`flex h-full flex-col rounded-[32px] p-4 ${bentoShellClassName}`}>
            <div className="mb-4 flex items-center gap-3 px-2">
              <div className="flex h-11 w-11 items-center justify-center rounded-[20px] bg-white/[0.06]">
                <FolderKanban className="h-5 w-5 text-slate-100" />
              </div>
              <div>
                <div className="text-sm font-medium text-white">任务目录</div>
              </div>
            </div>

            <div className={`space-y-3 rounded-[26px] p-3 ${bentoInnerCardClassName}`}>
              <div className="flex items-center gap-2 px-1 text-xs font-medium tracking-[0.2em] text-slate-500 uppercase">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                筛选任务
              </div>

              <label className="relative block">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className="w-full rounded-[20px] border border-white/[0.05] bg-white/[0.04] py-3 pl-10 pr-4 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-cyan-300/20 focus:bg-white/[0.05] focus:ring-2 focus:ring-cyan-300/10"
                  placeholder="搜索任务名称"
                />
              </label>

              <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)} className={`${bentoFieldClassName} bg-slate-950/90 [color-scheme:dark]`}>
                <option value="all">全部状态</option>
                <option value="draft">待执行</option>
                <option value="review">待人工审核</option>
                <option value="iterating">自动迭代中</option>
                <option value="completed">已完成</option>
                <option value="failed">执行异常</option>
              </select>

              <button
                type="button"
                onClick={reset}
                className="w-full rounded-[20px] bg-white/[0.05] px-4 py-3 text-sm text-slate-300 transition hover:bg-white/[0.08]"
              >
                清空筛选
              </button>
            </div>

            <div className={`mt-4 min-h-0 flex-1 overflow-hidden rounded-[26px] p-3 ${bentoInnerCardClassName}`}>
              <div className="mb-3 flex items-center justify-between gap-3 px-2">
                <div>
                  <div className="text-sm font-medium text-white">任务列表</div>
                  <div className="mt-1 text-xs text-slate-500">{tasks.length} 个结果</div>
                </div>
                <button
                  type="button"
                  onClick={() => void loadTasks()}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-[18px] bg-white/[0.05] text-slate-300 transition hover:bg-white/[0.08]"
                  aria-label="刷新任务列表"
                >
                  <RefreshCcw className="h-4 w-4" />
                </button>
              </div>

              {errorMessage ? (
                <div className="mb-3 rounded-[20px] bg-rose-400/10 px-4 py-3 text-sm text-rose-100">
                  {errorMessage}
                </div>
              ) : null}

              <div className="flex max-h-full flex-col gap-2.5 overflow-y-auto pr-1">
                {loading ? (
                  Array.from({ length: 5 }).map((_, index) => (
                    <div key={index} className="h-24 animate-pulse rounded-[22px] bg-white/[0.045]" />
                  ))
                ) : tasks.length ? (
                  tasks.map((task) => {
                    const statusMeta = getTaskStatusPresentation(task.status)
                    const active = task.id == focusTask?.id
                    const deleting = pendingActionTaskId == task.id && pendingActionType == 'delete'
                    const stopping = pendingActionTaskId == task.id && pendingActionType == 'stop-iteration'

                    return (
                      <div
                        key={task.id}
                        className={`w-full rounded-[22px] px-4 py-3 text-left transition ${
                          active
                            ? 'bg-white/[0.08] shadow-[0_0_0_1px_rgba(103,232,249,0.08)]'
                            : 'bg-white/[0.035] hover:bg-white/[0.06]'
                        }`}
                      >
                        <button type="button" onClick={() => setSelectedTaskId(task.id)} className="w-full text-left">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium text-slate-100">{task.title}</div>
                              <div className="mt-1 text-[11px] text-slate-500">{formatDateTime(task.updatedAt)}</div>
                            </div>
                            <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] ${getToneClass(statusMeta.tone)}`}>
                              {statusMeta.label}
                            </span>
                          </div>
                          <p className="mt-2 text-xs leading-5 text-slate-400">{task.latestSummary}</p>
                        </button>

                        <div className="mt-3 flex flex-wrap gap-2">
                          {task.status == 'iterating' ? (
                            <button
                              type="button"
                              disabled={!!pendingActionTaskId}
                              onClick={() => void handleStopIteration(task)}
                              className="inline-flex min-h-11 items-center gap-2 rounded-[18px] bg-amber-400/12 px-3 py-2 text-xs font-medium text-amber-100 transition hover:bg-amber-400/18 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <PauseCircle className="h-3.5 w-3.5" />
                              {stopping ? '关闭中...' : '关闭迭代'}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={!!pendingActionTaskId}
                            onClick={() => void handleDeleteTask(task)}
                            className="inline-flex min-h-11 items-center gap-2 rounded-[18px] bg-rose-400/10 px-3 py-2 text-xs font-medium text-rose-100 transition hover:bg-rose-400/16 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {deleting ? '删除中...' : '删除任务'}
                          </button>
                        </div>
                      </div>
                    )
                  })
                ) : (
                  <div className="rounded-[22px] bg-white/[0.035] px-4 py-6 text-sm leading-6 text-slate-400">
                    当前没有匹配到任务，可以调整筛选条件或新建任务。
                  </div>
                )}
              </div>
            </div>
          </aside>

          <section className="space-y-5">
            <section className="grid gap-4 md:grid-cols-3">
              {[
                ['任务总数', metrics.total, ''],
                ['待人工审核', metrics.review, ''],
                ['已完成', metrics.completed, ''],
              ].map(([label, value, hint]) => (
                <article key={label} className={`h-full p-5 ${bentoCardClassName}`}>
                  <div className="text-xs font-medium tracking-[0.18em] text-slate-500 uppercase">{label}</div>
                  <div className="mt-4 flex items-end justify-between gap-4">
                    <strong className="text-3xl font-semibold text-white">{value}</strong>
                    {hint ? <span className="text-xs text-slate-500">{hint}</span> : null}
                  </div>
                </article>
              ))}
            </section>

            <div className="flex items-center justify-between rounded-[22px] border border-white/[0.06] bg-white/[0.03] px-4 py-3 text-sm text-slate-300">
              <span>{latestVerifyHint}</span>
              <span className="text-xs text-slate-500">
                最近同步：{lastSyncedAt ? formatDateTime(lastSyncedAt) : '--'}
              </span>
            </div>

            <section className="grid auto-rows-[minmax(190px,auto)] gap-4 xl:grid-cols-12">
              <article className={`relative overflow-hidden p-6 xl:col-span-7 xl:h-[420px] ${bentoCardClassName}`}>
                <div className="absolute inset-y-[-25%] left-[-8%] w-24 rotate-[24deg] bg-[linear-gradient(180deg,rgba(255,255,255,0),rgba(103,232,249,0.18),rgba(255,255,255,0))] blur-3xl" />
                <div className="relative flex h-full flex-col justify-between gap-6">
                  <div className="min-h-0 space-y-4">
                    <div className="space-y-3">
                      <h2 className="max-w-2xl line-clamp-2 text-3xl font-semibold tracking-tight text-white">
                        {focusTask ? focusTask.title : '请选择一个任务'}
                      </h2>
                      {focusTask ? (
                        <div className="group/summary relative max-w-2xl overflow-hidden rounded-[24px] border border-white/[0.04] bg-white/[0.02] px-4 py-4">
                          <button
                            type="button"
                            onClick={() => setSummaryPreviewOpen(true)}
                            className="absolute right-3 top-3 z-10 inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-slate-950/72 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 opacity-0 shadow-[0_8px_24px_rgba(2,6,23,0.35)] transition hover:bg-slate-900/90 group-hover/summary:opacity-100"
                          >
                            <Maximize2 className="h-3.5 w-3.5" />
                            放大查看
                          </button>
                          <p className="max-h-[212px] overflow-y-auto overscroll-contain pr-2 whitespace-pre-wrap text-sm leading-7 text-slate-200 [scrollbar-color:rgba(148,163,184,0.35)_transparent] [scrollbar-width:thin]">
                            {summaryText || '暂无任务内容。'}
                          </p>
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-[linear-gradient(180deg,rgba(6,12,24,0),rgba(6,12,24,0.96))]" />
                        </div>
                      ) : <p className="max-w-2xl text-sm leading-7 text-slate-400">从左侧选择任务。</p>}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setDialogOpen(true)}
                      className="inline-flex items-center gap-2 rounded-[20px] bg-white/[0.08] px-4 py-3 text-sm text-slate-100 transition hover:bg-white/[0.12]"
                    >
                      <Plus className="h-4 w-4" />
                      新建任务
                    </button>
                    {focusTask ? (
                      <>
                        {focusTask.status == 'iterating' ? (
                          <button
                            type="button"
                            disabled={!!pendingActionTaskId}
                            onClick={() => void handleStopIteration(focusTask)}
                            className="inline-flex items-center gap-2 rounded-[20px] bg-amber-400/12 px-4 py-3 text-sm text-amber-100 transition hover:bg-amber-400/18 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <PauseCircle className="h-4 w-4" />
                            {pendingActionTaskId == focusTask.id && pendingActionType == 'stop-iteration' ? '关闭中...' : '关闭迭代'}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={!!pendingActionTaskId}
                          onClick={() => void handleDeleteTask(focusTask)}
                          className="inline-flex items-center gap-2 rounded-[20px] bg-rose-400/10 px-4 py-3 text-sm text-rose-100 transition hover:bg-rose-400/16 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <Trash2 className="h-4 w-4" />
                          {pendingActionTaskId == focusTask.id && pendingActionType == 'delete' ? '删除中...' : '删除任务'}
                        </button>
                      <Link
                        to={`/tasks/${focusTask.id}`}
                        className="inline-flex items-center gap-2 rounded-[20px] bg-white px-4 py-3 text-sm font-medium text-slate-950 transition hover:bg-slate-100"
                      >
                        进入工作台
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                      </>
                    ) : null}
                  </div>
                </div>
              </article>

              <article className={`p-5 xl:col-span-5 ${bentoCardClassName}`}>
                <div className="mb-5 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-medium tracking-[0.2em] text-slate-500 uppercase">当前状态</div>
                    <div className="mt-2 text-lg font-semibold text-white">{focusTask ? '任务状态' : '等待选择任务'}</div>
                  </div>
                  {focusTask && focusStatusMeta ? (
                    <span className={`rounded-full px-3 py-1 text-xs ${getToneClass(focusStatusMeta.tone)}`}>{focusStatusMeta.label}</span>
                  ) : null}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className={`p-4 ${bentoInnerCardClassName}`}>
                    <div className="text-xs text-slate-500">最近更新时间</div>
                    <div className="mt-2 text-sm font-medium text-white">{focusTask ? formatDateTime(focusTask.updatedAt) : '--'}</div>
                  </div>
                  <div className={`p-4 ${bentoInnerCardClassName}`}>
                    <div className="text-xs text-slate-500">测试图片</div>
                    <div className="mt-2 text-sm font-medium text-white">{focusTask?.testImageCount ?? focusTask?.testImages.length ?? 0} 张</div>
                  </div>
                  <div className={`p-4 ${bentoInnerCardClassName}`}>
                    <div className="text-xs text-slate-500">待迭代</div>
                    <div className="mt-2 text-sm font-medium text-white">{metrics.iterating} 个任务</div>
                  </div>
                </div>

                <p className="mt-4 text-sm leading-6 text-slate-400">
                  {focusTask?.latestSummary || '请选择任务。'}
                </p>
              </article>

              <article className={`p-5 xl:col-span-7 ${bentoCardClassName}`}>
                <div className="text-[11px] font-medium tracking-[0.2em] text-slate-500 uppercase">测试与模型</div>
                <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_0.8fr]">
                  <div className={`p-4 ${bentoInnerCardClassName}`}>
                    <div className="text-xs text-slate-500">任务要求</div>
                    <p className="mt-3 line-clamp-6 whitespace-pre-wrap text-sm leading-6 text-slate-200">
                      {focusTaskRequirement}
                    </p>
                  </div>
                  <div className="space-y-3">
                    <div className={`p-4 ${bentoInnerCardClassName}`}>
                      <div className="text-xs text-slate-500">测试数据</div>
                      <p className="mt-2 line-clamp-5 whitespace-pre-wrap text-sm leading-6 text-slate-200">{focusTaskTestData}</p>
                    </div>
                    <div className={`p-4 ${bentoInnerCardClassName}`}>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <div className="text-xs text-slate-500">开发模型</div>
                          <div className="mt-2 text-sm font-medium text-white">{focusTask?.developModel || '--'}</div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">校验模型</div>
                          <div className="mt-2 text-sm font-medium text-white">{focusTask?.verifyModel || '--'}</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </article>

              <article className={`p-5 xl:col-span-5 ${bentoCardClassName}`}>
                <div className="text-[11px] font-medium tracking-[0.2em] text-slate-500 uppercase">结果入口</div>
                <div className="mt-4 flex h-[calc(100%-1.5rem)] flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className={`p-4 ${bentoInnerCardClassName}`}>
                      <div className="text-xs text-slate-500">运行记录</div>
                      <div className="mt-2 text-sm font-medium text-white">{focusTask?.runCount ?? 0} 次</div>
                    </div>
                  </div>
                  {focusTask?.latestExecutionRunId || focusTask?.latestVerifyRunId ? (
                    <div className="flex flex-wrap gap-3">
                      {focusTask.latestExecutionRunId ? (
                        <Link
                          to={`/tasks/${focusTask.id}/result/${focusTask.latestExecutionRunId}`}
                          className="inline-flex w-fit items-center gap-2 rounded-[20px] bg-white/[0.08] px-4 py-3 text-sm text-slate-100 transition hover:bg-white/[0.12]"
                        >
                          查看最新产物
                          <ArrowRight className="h-4 w-4" />
                        </Link>
                      ) : null}
                      {focusTask.latestVerifyRunId ? (
                        <Link
                          to={`/tasks/${focusTask.id}/result/${focusTask.latestVerifyRunId}`}
                          className="inline-flex w-fit items-center gap-2 rounded-[20px] bg-cyan-400/10 px-4 py-3 text-sm text-cyan-100 transition hover:bg-cyan-400/18"
                        >
                          查看最新质检
                          <ArrowRight className="h-4 w-4" />
                        </Link>
                      ) : null}
                    </div>
                  ) : (
                    <div className="rounded-[20px] bg-white/[0.04] px-4 py-3 text-sm text-slate-400">暂无结果可查看</div>
                  )}
                </div>
              </article>
            </section>
          </section>
        </main>
      </div>

      {dialogOpen ? (
        <div className="fixed inset-0 z-50 overflow-hidden bg-[rgba(2,6,23,0.58)] px-4 backdrop-blur-xl">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(15,23,42,0.28),transparent_36%),linear-gradient(180deg,rgba(2,6,23,0.18),rgba(2,6,23,0.52))]" />
          <div className="relative flex min-h-screen items-center justify-center py-4">
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_32%,rgba(2,6,23,0.24)_100%)]" />
            <div className="relative max-h-[calc(100vh-2rem)] w-full max-w-[1120px] overflow-hidden rounded-[32px] bg-[linear-gradient(180deg,rgba(6,12,24,0.96),rgba(4,9,20,0.92))] shadow-[0_40px_140px_rgba(2,6,23,0.55),inset_0_1px_0_rgba(255,255,255,0.04)]">
              <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-[linear-gradient(180deg,rgba(56,189,248,0.05),transparent)]" />
              <div className="max-h-[calc(100vh-2rem)] overflow-y-auto p-6">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold text-white">创建任务</h2>
              </div>
              <button
                type="button"
                onClick={() => setDialogOpen(false)}
                className="rounded-full bg-white/[0.05] px-3 py-1.5 text-sm text-slate-400 transition hover:bg-white/[0.08] hover:text-slate-200"
              >
                关闭
              </button>
            </div>

            <div className="rounded-[28px] bg-black/12 p-1">
              <TaskComposer value={formState} onChange={(patch) => setFormState((current) => ({ ...current, ...patch }))} />
            </div>

            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button
                type="button"
                onClick={() => setDialogOpen(false)}
                className="rounded-[20px] bg-white/[0.06] px-4 py-3 text-sm text-slate-100 transition hover:bg-white/[0.10]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving || !formState.title.trim()}
                onClick={() => void handleCreateTask()}
                className="rounded-[20px] bg-white px-4 py-3 text-sm font-medium text-slate-950 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? '创建中...' : '创建任务'}
              </button>
            </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {summaryPreviewOpen && focusTask ? (
        <div className="fixed inset-0 z-[55] overflow-hidden bg-[rgba(2,6,23,0.72)] px-4 backdrop-blur-xl">
          <div className="relative flex min-h-screen items-center justify-center py-4">
            <div className="w-full max-w-4xl overflow-hidden rounded-[32px] border border-white/[0.08] bg-[linear-gradient(180deg,rgba(7,12,24,0.98),rgba(4,8,18,0.94))] shadow-[0_32px_100px_rgba(2,6,23,0.55)]">
              <div className="flex items-start justify-between gap-4 border-b border-white/[0.06] px-6 py-5">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium tracking-[0.2em] text-slate-500 uppercase">全文查看</div>
                  <h2 className="mt-3 truncate text-xl font-semibold text-white">{focusTask.title}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSummaryPreviewOpen(false)}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.06] text-slate-300 transition hover:bg-white/[0.1] hover:text-white"
                  aria-label="关闭全文查看"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="max-h-[70vh] overflow-y-auto px-6 py-5 [scrollbar-color:rgba(148,163,184,0.35)_transparent] [scrollbar-width:thin]">
                <div className={`rounded-[24px] p-5 ${bentoInnerCardClassName}`}>
                  <p className="whitespace-pre-wrap text-sm leading-7 text-slate-100">{summaryText || '暂无任务内容。'}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {deleteConfirmTask ? (
        <div className="fixed inset-0 z-[60] overflow-hidden bg-[rgba(2,6,23,0.72)] px-4 backdrop-blur-xl">
          <div className="relative flex min-h-screen items-center justify-center py-4">
            <div className="w-full max-w-xl rounded-[32px] border border-white/[0.08] bg-[linear-gradient(180deg,rgba(7,12,24,0.98),rgba(4,8,18,0.94))] p-6 shadow-[0_32px_100px_rgba(2,6,23,0.55)]">
              <div className="text-[11px] font-medium tracking-[0.2em] text-slate-500 uppercase">删除确认</div>
              <h2 className="mt-3 text-xl font-semibold text-white">确认删除这个任务？</h2>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-300">
                {`任务“${deleteConfirmTask.title}”删除后将一并移除历史运行记录。只有点击下方“确认删除”才会真正执行删除。`}
              </p>

              <div className={`mt-5 rounded-[24px] p-4 ${bentoInnerCardClassName}`}>
                <div className="text-sm font-medium text-white">{deleteConfirmTask.title}</div>
                <div className="mt-2 text-xs leading-5 text-slate-400">{deleteConfirmTask.latestSummary || '暂无任务摘要。'}</div>
              </div>

              <div className="mt-6 flex flex-wrap justify-end gap-3">
                <button
                  type="button"
                  disabled={pendingActionTaskId == deleteConfirmTask.id && pendingActionType == 'delete'}
                  onClick={() => setDeleteConfirmTask(null)}
                  className="rounded-[20px] bg-white/[0.06] px-4 py-3 text-sm text-slate-100 transition hover:bg-white/[0.10] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  先不删
                </button>
                <button
                  type="button"
                  disabled={pendingActionTaskId == deleteConfirmTask.id && pendingActionType == 'delete'}
                  onClick={() => void confirmDeleteTask()}
                  className="rounded-[20px] bg-rose-400/90 px-4 py-3 text-sm font-medium text-white transition hover:bg-rose-300 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {pendingActionTaskId == deleteConfirmTask.id && pendingActionType == 'delete' ? '删除中...' : '确认删除'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
