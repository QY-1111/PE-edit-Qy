import type { StoredTask, TaskRun, TaskVerdict } from '../types/task.js'
import { createChatCompletion } from './model-client.js'

const TEST_OUTPUT_MODEL = 'doubao-seed-1-8'
const VERIFY_EXPECTATION_CHAR_LIMIT = 1800
const VERIFY_TEST_CONDITIONS_CHAR_LIMIT = 1200
const VERIFY_OUTPUT_HEAD_LIMIT = 5000
const VERIFY_OUTPUT_TAIL_LIMIT = 1500

interface VerificationResult {
  verdict: TaskVerdict
  summary: string
  issues: string[]
}

interface ExecuteTaskOptions {
  verificationSummary?: string
  improvementHints?: string[]
}

interface ExecutionResult {
  output: string
  prompt: string
}

function getDevelopApiKey() {
  return process.env.PE_DEVELOP_API_KEY?.trim() || process.env.AIHUBMIX_API_KEY?.trim()
}

function getVerifyApiKey() {
  return process.env.PE_VERIFY_API_KEY?.trim() || process.env.AIHUBMIX_API_KEY?.trim()
}

export function sanitizeModelOutput(raw: string) {
  const trimmed = raw.trim()

  if (!trimmed.startsWith('```')) {
    return trimmed
  }

  return trimmed
    .replace(/^```[a-zA-Z0-9_-]*\s*/, '')
    .replace(/\s*```$/, '')
    .trim()
}

function toOptimizationHint(text: string) {
  return text
    .trim()
    .replace(/^当前未通过原因[:：]?\s*/u, '')
    .replace(/^未通过原因[:：]?\s*/u, '')
    .replace(/^问题[:：]?\s*/u, '')
    .replace(/未通过/g, '需重点优化')
    .replace(/失败/g, '需重点优化')
    .replace(/\s+/g, ' ')
}

function normalizeRuleLine(text: string) {
  return text
    .trim()
    .replace(/^[-*•]\s*/, '')
    .replace(/^\d+[.)、]\s*/, '')
    .replace(/\s+/g, ' ')
}

function toRuleLines(text: string) {
  return text
    .split(/\r?\n+/)
    .map(normalizeRuleLine)
    .filter(Boolean)
}

function dedupeLines(lines: string[], limit?: number) {
  const seen = new Set<string>()
  const unique: string[] = []

  for (const line of lines) {
    const normalized = normalizeRuleLine(line).toLowerCase()

    if (!normalized || seen.has(normalized)) {
      continue
    }

    seen.add(normalized)
    unique.push(normalizeRuleLine(line))

    if (limit && unique.length >= limit) {
      break
    }
  }

  return unique
}

function buildRuleSection(title: string, lines: string[]) {
  const normalizedLines = dedupeLines(lines)

  if (!normalizedLines.length) {
    return [title, '- 暂无补充内容。']
  }

  return [
    title,
    ...normalizedLines.map((line, index) => `${index + 1}. ${line}`),
  ]
}

export function buildExecutionPrompt(task: StoredTask, options?: ExecuteTaskOptions) {
  const imageHint = task.testImages.length
    ? `- 测试图片：共 ${task.testImages.length} 张，已随请求一并提供，请结合图片一起完成任务。`
    : '- 测试图片：本次没有附图。'
  const expectationRules = toRuleLines(task.expectation)
  const testConditionRules = toRuleLines(task.testConditions)
  const improvementHints = dedupeLines(options?.improvementHints?.filter(Boolean).map(toOptimizationHint) ?? [], 8)
  const optimizationSummary = options?.verificationSummary?.trim()
    ? toOptimizationHint(options.verificationSummary)
    : ''
  const optimizationSection = improvementHints.length || optimizationSummary
    ? [
        '',
        '当前未满足的关键问题：',
        optimizationSummary ? `- 质检结论摘要：${optimizationSummary}` : null,
        ...improvementHints.map((hint, index) => `${index + 1}. ${hint}`),
        '',
        '本轮收敛要求：',
        '- 上述问题全部视为必须修正的硬性约束，优先级高于措辞优化。',
        '- 请把这些问题直接转化为最终输出中的明确限制，不要只做表面改写。',
        '- 同类问题不要换一种说法重复出现，也不要保留待填写模板、占位符或示例骨架。',
        '- 不要提及上一轮是否失败，不要复述质检过程，只输出符合最终预期的结果。',
      ].filter((item): item is string => Boolean(item))
    : []

  return [
    '请基于以下 PE 任务直接生成最终结果。',
    '只输出最终内容，不要解释思考过程，不要补充前言，不要使用 Markdown 代码块包裹结果。',
    '',
    `任务标题：${task.title}`,
    '',
    '任务背景：',
    task.description,
    '',
    '执行原则：',
    '1. 先满足字数、格式、字段、数量、顺序、禁用项等硬性限制，再考虑表达优化。',
    '2. 只要要求里出现“必须、只能、不得、禁止、精确等于、至少、至多、固定字段”等字样，都必须逐条满足。',
    '3. 禁止输出模板、占位符、待填写示例、解释说明、候选方案、过程描述或额外包裹文本。',
    '4. 输出前请自行逐条检查；若任一硬性要求未满足，先改写到满足后再输出。',
    '',
    ...buildRuleSection('硬性目标与限制：', expectationRules),
    '',
    ...buildRuleSection('测试条件与验收方式：', testConditionRules),
    '',
    '补充说明：',
    imageHint,
    ...optimizationSection,
  ].join('\n')
}

function compactTextBlock(label: string, value: string, limit: number) {
  const trimmed = value.trim()

  if (trimmed.length <= limit) {
    return trimmed
  }

  return `${trimmed.slice(0, limit)}\n\n[${label}内容过长，已截断，省略 ${trimmed.length - limit} 个字符]`
}

function compactCandidateOutput(candidateOutput: string) {
  const trimmed = candidateOutput.trim()
  const totalLimit = VERIFY_OUTPUT_HEAD_LIMIT + VERIFY_OUTPUT_TAIL_LIMIT

  if (trimmed.length <= totalLimit) {
    return trimmed
  }

  const head = trimmed.slice(0, VERIFY_OUTPUT_HEAD_LIMIT)
  const tail = trimmed.slice(-VERIFY_OUTPUT_TAIL_LIMIT)
  const omitted = trimmed.length - totalLimit

  return `${head}\n\n[待校验输出中间已省略 ${omitted} 个字符]\n\n${tail}`
}

export function buildVerificationPrompt(task: StoredTask, candidateOutput: string) {
  return [
    '请作为 PE 校验模型，对以下结果做通过性判断。',
    '你的唯一职责，是判断当前 PE 产物是否满足最终预期。',
    '如果有任何一条硬性要求未满足，必须判定为 fail。',
    '如果未通过，只列出当前未通过原因，这些原因会直接用于下一轮 PE 迭代。',
    'issues 必须具体、可执行、互不重复，优先指出格式、字数、字段、禁用项、精确匹配等阻断问题，最多返回 5 条。',
    '请只返回合法 JSON，不要补充解释，结构必须如下：',
    '{"verdict":"pass|fail","summary":"一句话总结","issues":["问题1","问题2"]}',
    '',
    `任务标题：${task.title}`,
    '',
    '预期目标：',
    compactTextBlock('预期目标', task.expectation, VERIFY_EXPECTATION_CHAR_LIMIT),
    '',
    '测试条件：',
    compactTextBlock('测试条件', task.testConditions, VERIFY_TEST_CONDITIONS_CHAR_LIMIT),
    '',
    '待校验输出：',
    compactCandidateOutput(candidateOutput),
  ].join('\n')
}

function extractJsonLikeContent(raw: string) {
  const normalized = sanitizeModelOutput(raw)

  if (normalized.startsWith('{') && normalized.endsWith('}')) {
    return normalized
  }

  const start = normalized.indexOf('{')
  const end = normalized.lastIndexOf('}')

  if (start >= 0 && end > start) {
    return normalized.slice(start, end + 1)
  }

  return normalized
}

export function parseVerificationResult(raw: string): VerificationResult {
  try {
    const parsed = JSON.parse(extractJsonLikeContent(raw)) as Partial<VerificationResult>
    const verdict = parsed.verdict == 'pass' ? 'pass' : 'fail'
    const summary = typeof parsed.summary == 'string' && parsed.summary.trim() ? parsed.summary.trim() : '模型已完成本轮校验。'
    const issues = Array.isArray(parsed.issues)
      ? parsed.issues.filter((item): item is string => typeof item == 'string' && item.trim().length > 0).map((item) => item.trim())
      : []

    return {
      verdict,
      summary,
      issues: dedupeLines(issues, 5),
    }
  } catch {
    const fallbackSummary = sanitizeModelOutput(raw) || '校验模型返回格式不稳定，已按未通过处理。'

    return {
      verdict: 'fail',
      summary: fallbackSummary,
      issues: [],
    }
  }
}

export function buildManualVerificationOutput(candidateRun: TaskRun, verdict: TaskVerdict, notes: string) {
  const verdictLabel = verdict == 'pass' ? '通过' : verdict == 'fail' ? '未通过' : '待判断'

  return [
    `校验结论：${verdictLabel}`,
    `引用结果：${candidateRun.id}`,
    '',
    '校验备注：',
    notes,
  ].join('\n')
}

export async function executeTask(task: StoredTask, options?: ExecuteTaskOptions): Promise<ExecutionResult> {
  const prompt = buildExecutionPrompt(task, options)
  const output = await createChatCompletion({
    model: TEST_OUTPUT_MODEL,
    systemPrompt: '你是 PE 开发平台中的执行模型。你的任务是严格依据用户给出的规则和素材，直接产出最终可用结果。',
    userPrompt: prompt,
    images: task.testImages,
    apiKey: getDevelopApiKey(),
    timeoutMs: 45_000,
    maxAttempts: 2,
  })

  return {
    output: sanitizeModelOutput(output),
    prompt,
  }
}

export async function verifyTask(task: StoredTask, candidateOutput: string) {
  const output = await createChatCompletion({
    model: task.verifyModel,
    systemPrompt: '你是 PE 开发平台中的校验模型。你需要严格按预期目标判断输出是否合格，并只返回 JSON。',
    userPrompt: buildVerificationPrompt(task, candidateOutput),
    apiKey: getVerifyApiKey(),
    timeoutMs: 60_000,
    maxAttempts: 2,
    requestLabel: '模型校验',
  })

  return parseVerificationResult(output)
}
