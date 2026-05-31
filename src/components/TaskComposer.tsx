import { useId, useState } from 'react'
import { Expand, ImagePlus, Upload, X } from 'lucide-react'
import { bentoCardClassName, bentoFieldClassName, bentoInnerCardClassName } from '@/lib/bento-ui'

type TaskComposerValue = {
  title?: string
  description?: string
  expectation?: string
  testConditions?: string
  testImages?: string[]
  developModel?: string
  verifyModel?: string
}

interface TaskComposerProps {
  value: TaskComposerValue
  onChange: (patch: Partial<TaskComposerValue>) => void
}

type ExpandedEditorKey = 'description' | 'expectation' | 'testConditions' | null

async function compressImage(file: File) {
  const imageBitmap = await createImageBitmap(file)
  const maxSide = 1600
  const ratio = Math.min(1, maxSide / Math.max(imageBitmap.width, imageBitmap.height))
  const width = Math.max(1, Math.round(imageBitmap.width * ratio))
  const height = Math.max(1, Math.round(imageBitmap.height * ratio))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height

  const context = canvas.getContext('2d')

  if (!context) {
    imageBitmap.close()
    throw new Error('图片压缩失败')
  }

  context.drawImage(imageBitmap, 0, 0, width, height)
  imageBitmap.close()

  return new Promise<string>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('图片压缩失败'))
          return
        }

        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('图片读取失败'))
        reader.readAsDataURL(blob)
      },
      'image/jpeg',
      0.82,
    )
  })
}

export function TaskComposer({ value, onChange }: TaskComposerProps) {
  const uploadInputId = useId()
  const [uploadMessage, setUploadMessage] = useState('')
  const [expandedEditor, setExpandedEditor] = useState<ExpandedEditorKey>(null)

  const uploadedCount = value.testImages?.length ?? 0

  async function handleUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    const remaining = Math.max(0, 6 - uploadedCount)

    if (!files.length || remaining == 0) {
      setUploadMessage(remaining == 0 ? '最多保留 6 张参考图。' : '')
      event.target.value = ''
      return
    }

    try {
      const nextFiles = files.slice(0, remaining)
      const nextImages = await Promise.all(nextFiles.map((file) => compressImage(file)))
      onChange({ testImages: [...(value.testImages ?? []), ...nextImages] })
      setUploadMessage(files.length > remaining ? '已保留前 6 张参考图，并已自动压缩。' : '图片已自动压缩后保存。')
    } catch (error) {
      setUploadMessage(error instanceof Error ? error.message : '图片上传失败')
    } finally {
      event.target.value = ''
    }
  }

  function removeImage(index: number) {
    onChange({
      testImages: (value.testImages ?? []).filter((_, imageIndex) => imageIndex != index),
    })
  }

  const expandedEditorConfig =
    expandedEditor == 'description'
      ? {
          title: '放大编辑任务背景',
          placeholder: '说明业务背景、规则来源、输入上下文和需要关注的问题。',
          value: value.description || '',
          onChange: (nextValue: string) => onChange({ description: nextValue }),
        }
      : expandedEditor == 'expectation'
        ? {
            title: '放大编辑预期目标',
            placeholder: '描述合格结果、禁止项、结构约束和成功判断标准。',
            value: value.expectation || '',
            onChange: (nextValue: string) => onChange({ expectation: nextValue }),
          }
        : expandedEditor == 'testConditions'
          ? {
              title: '放大编辑测试条件',
              placeholder: '说明测试输入、边界约束、通过标准、特殊场景和验证方式。',
              value: value.testConditions || '',
              onChange: (nextValue: string) => onChange({ testConditions: nextValue }),
            }
          : null

  return (
    <>
      <div className="space-y-5">
        <label className="space-y-2">
        <span className="text-sm text-slate-300">任务标题</span>
        <input
          value={value.title || ''}
          onChange={(event) => onChange({ title: event.target.value })}
          className={bentoFieldClassName}
          placeholder="例如：PE 规则测试工作台升级"
        />
        </label>

        <label className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-slate-300">任务背景</span>
            <button
              type="button"
              onClick={() => setExpandedEditor('description')}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs text-slate-200 transition hover:bg-white/[0.1]"
            >
              <Expand className="h-3.5 w-3.5" />
              放大编辑
            </button>
          </div>
          <textarea
            value={value.description || ''}
            onChange={(event) => onChange({ description: event.target.value })}
            className={`${bentoFieldClassName} min-h-28 resize-none`}
            placeholder="简要说明这个任务是做什么的。"
          />
        </label>

        <div className="grid gap-5 xl:grid-cols-[0.88fr_1.12fr]">
          <section className={`${bentoCardClassName} p-5`}>
            <div className="mb-5">
              <h3 className="text-lg font-semibold text-white">预期目标</h3>
            </div>

            <div className="space-y-4">
              <label className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-slate-300">任务要求</span>
                  <button
                    type="button"
                    onClick={() => setExpandedEditor('expectation')}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs text-slate-200 transition hover:bg-white/[0.1]"
                  >
                    <Expand className="h-3.5 w-3.5" />
                    放大编辑
                  </button>
                </div>
                <textarea
                  value={value.expectation || ''}
                  onChange={(event) => onChange({ expectation: event.target.value })}
                  className={`${bentoFieldClassName} min-h-[16rem] resize-none`}
                  placeholder="描述合格结果、禁止项、结构约束和成功判断标准。"
                />
              </label>
            </div>
          </section>

          <section className={`${bentoCardClassName} p-5`}>
            <div className="mb-5 flex items-center gap-2">
              <ImagePlus className="h-4 w-4 text-cyan-200" />
              <h3 className="text-lg font-semibold text-white">测试数据</h3>
            </div>

            <div className="grid gap-4 xl:items-stretch xl:grid-cols-[0.92fr_1.08fr]">
              <div className={`flex h-full flex-col rounded-[28px] p-4 ${bentoInnerCardClassName}`}>
                <div className="mb-4 flex min-h-[4.75rem] items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">测试条件说明</div>
                    <div className="mt-1 text-xs leading-5 text-slate-500">填写输入样例、边界约束、通过标准和特殊场景。</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedEditor('testConditions')}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs text-slate-200 transition hover:bg-white/[0.1]"
                  >
                    <Expand className="h-3.5 w-3.5" />
                    放大编辑
                  </button>
                </div>
                <textarea
                  value={value.testConditions || ''}
                  onChange={(event) => onChange({ testConditions: event.target.value })}
                  className={`${bentoFieldClassName} min-h-[16rem] flex-1 resize-none`}
                  placeholder="说明测试输入、边界约束、通过标准、特殊场景和验证方式。"
                />
              </div>

              <div className={`flex h-full flex-col rounded-[28px] p-4 ${bentoInnerCardClassName}`}>
                <div className="mb-4 flex min-h-[4.75rem] flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">测试图片</div>
                    <div className="mt-1 text-xs text-slate-500">已上传 {uploadedCount} / 6 张</div>
                  </div>
                  <label
                    htmlFor={uploadInputId}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl bg-white/[0.06] px-4 py-2 text-sm text-slate-100 transition hover:bg-cyan-400/10 hover:text-white"
                  >
                    <Upload className="h-4 w-4 text-cyan-200" />
                    <span>{uploadedCount ? '继续添加' : '上传测试图片'}</span>
                  </label>
                </div>
                <input id={uploadInputId} type="file" accept="image/*" multiple className="sr-only" onChange={handleUpload} />

                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>{uploadedCount ? '可继续补图，超出部分会自动忽略。' : '最多 6 张，图片会自动压缩后保存。'}</span>
                  <span>{uploadMessage || ''}</span>
                </div>

                {uploadedCount ? (
                  <div className="max-h-[30rem] overflow-y-auto pr-1">
                    <div className="grid gap-3 sm:grid-cols-2">
                      {(value.testImages ?? []).map((image, index) => (
                        <article key={`${index}-${image.slice(0, 32)}`} className="group relative overflow-hidden rounded-[24px] border border-white/[0.05] bg-slate-950/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                          <img src={image} alt={`测试预览 ${index + 1}`} className="aspect-[16/10] w-full object-cover transition duration-300 group-hover:scale-[1.02]" loading="lazy" />
                          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-slate-950/88 via-slate-950/44 to-transparent px-4 py-3">
                            <span className="rounded-full bg-black/30 px-2.5 py-1 text-[11px] text-slate-100 backdrop-blur-sm">
                              测试图 #{index + 1}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeImage(index)}
                            className="absolute right-3 top-3 inline-flex h-10 w-10 items-center justify-center rounded-full bg-slate-950/80 text-slate-100 transition hover:bg-rose-500/90"
                            aria-label={`删除第 ${index + 1} 张测试图`}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </article>
                      ))}
                    </div>
                  </div>
                ) : (
                  <label
                    htmlFor={uploadInputId}
                    className="flex min-h-[16rem] flex-1 cursor-pointer flex-col items-center justify-center rounded-[24px] bg-white/[0.04] px-6 py-8 text-center transition hover:bg-cyan-400/6"
                  >
                    <div className="rounded-full bg-white/[0.06] p-3">
                      <Upload className="h-5 w-5 text-cyan-200" />
                    </div>
                    <div className="mt-4 text-sm font-medium text-white">上传测试图片</div>
                    <div className="mt-1 text-xs leading-5 text-slate-500">最多 6 张</div>
                  </label>
                )}
              </div>
            </div>
          </section>
        </div>

        <section className={`${bentoCardClassName} p-5`}>
        <div className="mb-4">
          <h3 className="text-lg font-semibold text-white">模型配置</h3>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="space-y-2">
            <span className="text-sm text-slate-300">开发模型</span>
            <input
              value={value.developModel || ''}
              onChange={(event) => onChange({ developModel: event.target.value })}
              className={bentoFieldClassName}
              placeholder="输入生成阶段使用的模型"
            />
          </label>
          <label className="space-y-2">
            <span className="text-sm text-slate-300">校验模型</span>
            <input
              value={value.verifyModel || ''}
              onChange={(event) => onChange({ verifyModel: event.target.value })}
              className={bentoFieldClassName}
              placeholder="输入复核阶段使用的模型"
            />
          </label>
        </div>
        <div className={`mt-4 rounded-[20px] px-4 py-3 text-sm text-slate-300 ${bentoInnerCardClassName}`}>
          测试产物模型固定为 `doubao-seed-1-8`，开发与校验建议统一使用 Gemini。
        </div>
        </section>
      </div>

      {expandedEditorConfig ? (
        <div className="fixed inset-0 z-50 overflow-hidden bg-[rgba(2,6,23,0.72)] px-4 backdrop-blur-xl">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(103,232,249,0.06),transparent_28%),linear-gradient(180deg,rgba(2,6,23,0.18),rgba(2,6,23,0.52))]" />
          <div className="relative flex min-h-screen items-center justify-center py-4">
            <div className="relative w-full max-w-5xl overflow-hidden rounded-[32px] bg-[linear-gradient(180deg,rgba(5,10,20,0.98),rgba(3,7,15,0.95))] shadow-[0_40px_140px_rgba(0,0,0,0.56),inset_0_1px_0_rgba(255,255,255,0.05)]">
              <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-[linear-gradient(180deg,rgba(103,232,249,0.04),transparent)]" />
              <div className="relative p-6">
                <div className="mb-4 flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-xl font-semibold text-white">{expandedEditorConfig.title}</h3>
                    <p className="text-sm text-slate-400">支持更长文本观察与编辑。</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedEditor(null)}
                    className="rounded-full bg-white/[0.05] px-3 py-1.5 text-sm text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
                  >
                    关闭
                  </button>
                </div>
                <textarea
                  value={expandedEditorConfig.value}
                  onChange={(event) => expandedEditorConfig.onChange(event.target.value)}
                  className={`${bentoFieldClassName} min-h-[64vh] resize-none text-sm leading-7`}
                  placeholder={expandedEditorConfig.placeholder}
                  autoFocus
                />
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setExpandedEditor(null)}
                    className="rounded-2xl bg-cyan-500 px-4 py-3 text-sm font-medium text-white transition hover:bg-cyan-400"
                  >
                    完成编辑
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
