import { useMemo, useState } from 'react'
import { Check, Copy, Expand, X } from 'lucide-react'
import { bentoCardClassName, bentoInnerCardClassName } from '@/lib/bento-ui'
import type { TaskItem } from '@/types/task'
import { buildExecutionTemplatePreview, buildVerificationTemplatePreview } from '@/utils/prompt-template'

type TemplateMode = 'execution' | 'verification'

interface PromptTemplateCardProps {
  task: Pick<TaskItem, 'title' | 'description' | 'expectation' | 'testConditions' | 'testImages' | 'developModel' | 'verifyModel'>
  defaultMode?: TemplateMode
}

export function PromptTemplateCard({ task, defaultMode = 'execution' }: PromptTemplateCardProps) {
  const [mode, setMode] = useState<TemplateMode>(defaultMode)
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const executionTemplate = useMemo(() => buildExecutionTemplatePreview(task), [task])
  const verificationTemplate = useMemo(() => buildVerificationTemplatePreview(task), [task])

  const templateText = mode == 'execution' ? executionTemplate : verificationTemplate
  const activeModel = mode == 'execution' ? task.developModel : task.verifyModel
  const modeLabel = mode == 'execution' ? '执行 PE 正文' : '校验模板'
  const modeHint = mode == 'execution' ? '这里展示当前真正会上屏、可直接提交的执行 PE 正文。' : '这里展示系统发给校验模型的模板，待校验输出会在运行时注入。'

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(templateText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  return (
    <>
      <section className={`p-5 ${bentoCardClassName}`}>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-white">当前生效内容</h2>
            <p className="text-sm text-slate-400">{modeHint}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setMode('execution')}
              className={`rounded-full px-3 py-1.5 text-xs transition ${mode == 'execution' ? 'bg-cyan-400/12 text-cyan-100' : 'bg-white/[0.06] text-slate-300 hover:bg-white/[0.1]'}`}
            >
              执行 PE
            </button>
            <button
              type="button"
              onClick={() => setMode('verification')}
              className={`rounded-full px-3 py-1.5 text-xs transition ${mode == 'verification' ? 'bg-cyan-400/12 text-cyan-100' : 'bg-white/[0.06] text-slate-300 hover:bg-white/[0.1]'}`}
            >
              校验模板
            </button>
          </div>
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-full bg-white/[0.06] px-3 py-1 text-xs text-slate-300">{modeLabel}</span>
            <span className="text-sm text-slate-400">当前模型：{activeModel}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs text-slate-200 transition hover:bg-white/[0.1]"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? '已复制' : '复制内容'}
            </button>
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs text-slate-200 transition hover:bg-white/[0.1]"
            >
              <Expand className="h-3.5 w-3.5" />
              放大查看
            </button>
          </div>
        </div>

        <pre className={`max-h-[420px] overflow-auto whitespace-pre-wrap p-5 text-sm leading-7 text-slate-200 ${bentoInnerCardClassName}`}>{templateText}</pre>
      </section>

      {expanded ? (
        <div className="fixed inset-0 z-50 overflow-hidden bg-[rgba(2,6,23,0.72)] px-4 backdrop-blur-xl">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(103,232,249,0.06),transparent_28%),linear-gradient(180deg,rgba(2,6,23,0.18),rgba(2,6,23,0.52))]" />
          <div className="relative flex min-h-screen items-center justify-center py-4">
            <div className="relative w-full max-w-6xl overflow-hidden rounded-[32px] bg-[linear-gradient(180deg,rgba(5,10,20,0.98),rgba(3,7,15,0.95))] shadow-[0_40px_140px_rgba(0,0,0,0.56),inset_0_1px_0_rgba(255,255,255,0.05)]">
              <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-[linear-gradient(180deg,rgba(103,232,249,0.04),transparent)]" />
              <div className="relative p-6">
                <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-xl font-semibold text-white">当前生效内容 · {modeLabel}</h3>
                    <p className="text-sm text-slate-400">当前模型：{activeModel}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-sm text-slate-300 transition hover:bg-white/[0.1] hover:text-white"
                  >
                    <X className="h-4 w-4" />
                    关闭
                  </button>
                </div>
                <pre className={`max-h-[72vh] overflow-auto whitespace-pre-wrap p-5 text-sm leading-7 text-slate-200 ${bentoInnerCardClassName}`}>{templateText}</pre>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
