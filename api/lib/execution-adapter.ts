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

function stripCaseSpecificReferences(text: string) {
  return text
    .replace(/图\s*\d+/giu, '输入图片')
    .replace(/第\s*\d+\s*张/giu, '输入图片')
    .replace(/\bid\s*[:：]?\s*[a-z0-9_-]+\b/giu, '相关条目')
    .replace(/单图(?:情况)?下?/gu, '对应输入规模下')
    .replace(/多图(?:情况)?下?/gu, '对应输入规模下')
    .replace(/首图|封面图/gu, '输入图片')
    .replace(/测试图片[:：]?\s*共\s*\d+\s*张/gu, '输入素材')
    .replace(/测试图片[:：]?\s*本次没有附图/gu, '输入素材')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeConstraintSubject(subject: string) {
  const normalized = stripCaseSpecificReferences(subject)
    .replace(/[：:，,。；;]+$/g, '')
    .trim()

  if (!normalized) {
    return '相关字段'
  }

  return normalized
}

function buildAbstractTestConditionRules(task: StoredTask) {
  const normalizedLines = toRuleLines(task.testConditions)
  const rules: string[] = []

  for (const line of normalizedLines) {
    const normalized = stripCaseSpecificReferences(line)

    if (!normalized) {
      continue
    }

    if (/多样性|都相同|不能相同|长度分布|不同条目|不同 id|不同的id/u.test(normalized)) {
      rules.push('多条同构内容在满足硬约束的前提下需要保持有效差异，不能全部同长同形或完全相同。')
      continue
    }

    if (/数组长度|数量|条数|个数|至少|至多|精确|等于|固定/u.test(normalized)) {
      rules.push('输出数量、条目数、字段数量和映射关系必须与任务要求严格一致。')
      continue
    }

    if (/格式|json|字段|schema|结构|合法/u.test(normalized)) {
      rules.push('输出结构、字段名、字段顺序和数据类型必须严格合法。')
      continue
    }

    if (/字数|长度|字符/u.test(normalized)) {
      rules.push('所有字段都必须严格落在要求的长度区间内。')
      continue
    }

    if (/图片|输入图片|输入素材|附图/u.test(normalized)) {
      rules.push('如请求附带图片，仅将图片作为输入素材理解任务，不要在结果中回显测试编号、图片序号或统计信息。')
      continue
    }

    rules.push(normalized)
  }

  if (task.testImages.length) {
    rules.push('如请求附带图片，仅将图片作为输入素材理解任务，不要在结果中回显测试编号、图片序号或统计信息。')
  }

  return dedupeLines(rules)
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

function buildImprovementConstraint(text: string) {
  const normalized = stripCaseSpecificReferences(toOptimizationHint(text))

  if (!normalized) {
    return ''
  }

  const upperBoundMatch = normalized.match(/^(.*?)\s*(?:长度超限|过长|超出上限)/u)

  if (upperBoundMatch) {
    return `${normalizeConstraintSubject(upperBoundMatch[1])}必须控制在要求上限内，不得超出限定长度或数量。`
  }

  const lowerBoundMatch = normalized.match(/^(.*?)\s*(?:过短|不足|低于下限|未达到下限)/u)

  if (lowerBoundMatch) {
    return `${normalizeConstraintSubject(lowerBoundMatch[1])}必须达到要求下限，不得低于限定长度或数量。`
  }

  const missingMatch = normalized.match(/^(.*?)\s*(?:缺少|缺失|遗漏)/u)

  if (missingMatch) {
    return `${normalizeConstraintSubject(missingMatch[1])}必须补齐，不得遗漏必填信息、字段或必要内容。`
  }

  const identicalMatch = normalized.match(/^(.*?)\s*(?:都相同|完全相同)/u)

  if (identicalMatch) {
    return `${normalizeConstraintSubject(identicalMatch[1])}需要做出有效差异，不能全部相同。`
  }

  if (/语气|口吻|文风/u.test(normalized)) {
    return '整体语气和文风必须收紧到目标风格，避免偏离预期。'
  }

  if (/格式|json|字段|schema|结构|不合法/u.test(normalized)) {
    return '输出结构、字段名和格式必须严格合法，不得出现额外字段或非法包裹。'
  }

  if (/禁用|禁用词|营销|ai 味|AI 味/u.test(normalized)) {
    return '必须严格避开禁用表达和不符合预期的语气风格。'
  }

  if (/解释|前言|后记|额外|包裹/u.test(normalized)) {
    return '最终输出只能保留结果本身，不得附带解释、前言、后记或额外包裹文本。'
  }

  if (/关键词|关键字|命中|贴合|偏题|跑题/u.test(normalized)) {
    return '结果必须完整命中要求中的关键词、主题和关键信息，不得偏题。'
  }

  return '必须把上一轮暴露出的约束转化为内部检查项，并在输出前逐条自检到完全满足。'
}

const genericOptimizationRuleCatalog = [
  {
    patterns: [/格式|json|字段|schema|结构|数组|对象|键名|合法/u],
    rule: '先固定输出结构、字段名、字段顺序与数据类型，再填充内容，禁止额外字段、解释文字或非法包裹。',
  },
  {
    patterns: [/字数|长度|字符|超限|不达标|过长|过短/u],
    rule: '先锁定每个字段的长度范围与数量边界，生成后逐项复核，任何超限或不足都先修正再输出。',
  },
  {
    patterns: [/多样性|都相同|不能相同|字数分布|长度分布|不同的id|不同 id|不同条目/u],
    rule: '当同一任务需要生成多条同构内容时，先为各字段制定长度分配表，再逐条生成，禁止所有条目的同一字段落成同一字数。',
  },
  {
    patterns: [/数量|条数|个数|至少|至多|精确|等于|固定|顺序/u],
    rule: '凡是数量、顺序、固定值、上下限这类可校验约束，都必须逐条命中，不得用大致接近替代精确满足。',
  },
  {
    patterns: [/禁用|禁用词|禁用句式|营销|ai 味|AI 味|语气|口吻|文风/u],
    rule: '严格避开禁用词、禁用句式和不符合要求的表达风格，风格优化必须建立在硬约束已满足的前提下。',
  },
  {
    patterns: [/用户输入|主锚点|锚点|核心信息|无关|脱离|关联|贴合|偏题|跑题/u],
    rule: '当输入中存在明确主题、主体或目标时，必须以该信息为主锚点，禁止偏题、换题或用其他场景替代。',
  },
  {
    patterns: [/虚构|捏造|幻觉|不存在|编造/u],
    rule: '只能基于已给出的事实、图片和输入信息延展，不得补写不存在的设定、事件、地点或身份信息。',
  },
  {
    patterns: [/模板|占位符|示例|解释|过程|候选/u],
    rule: '最终输出必须可直接使用，禁止保留模板骨架、占位符、候选方案、解释说明或过程性文字。',
  },
]

function hasPatternMatch(sources: string[], patterns: RegExp[]) {
  return sources.some((source) => patterns.some((pattern) => pattern.test(source)))
}

function inferGenericOptimizationRules(improvementHints: string[], optimizationSummary: string) {
  const sources = [...improvementHints, optimizationSummary].filter(Boolean)

  if (!sources.length) {
    return []
  }

  const inferredRules = ['先处理结构、字段、长度、数量、顺序等可校验硬约束，再处理措辞和风格润色。']

  for (const item of genericOptimizationRuleCatalog) {
    if (hasPatternMatch(sources, item.patterns)) {
      inferredRules.push(item.rule)
    }
  }

  inferredRules.push('把未通过原因抽象成可复用约束并落实到当前任务，不要只对上一轮具体样例做表面修补。')

  return dedupeLines(inferredRules, 6)
}

function inferExecutionChecklist(improvementHints: string[], optimizationSummary: string) {
  const sources = [...improvementHints, optimizationSummary].filter(Boolean)

  if (!sources.length) {
    return []
  }

  const checklist: string[] = []
  const hasLengthIssue = hasPatternMatch(sources, [/字数|长度|字符|超限|不达标|过长|过短/u])
  const hasDiversityIssue = hasPatternMatch(sources, [/多样性|都相同|不能相同|字数分布|长度分布|不同的id|不同 id|不同条目/u])

  if (hasLengthIssue) {
    checklist.push('先为每个字段设定目标字数，再开始生成；存在上限时默认预留 1-3 个字安全余量，避免贴着上限写。')
    checklist.push('生成后逐条逐字段重新计数；任何字段低于下限或高于上限，都整条重写，不要只删补个别词。')
  }

  if (hasDiversityIssue) {
    checklist.push('若要生成多条同构内容，先给 title、body、info_copy 这类字段分配不同长度档位，再写具体内容。')
    checklist.push('同一字段至少出现 2 种长度；当条目数大于等于 4 时，优先做到 3 种长度，避免全部相同。')
  }

  if (hasLengthIssue && hasDiversityIssue) {
    checklist.push('长度分配优先满足合法区间，再满足多样性；不要为了做出差异而把某些条目写到超长或过短。')
  }

  return dedupeLines(checklist, 5)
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

function buildExecutionPromptBody(task: StoredTask, options?: ExecuteTaskOptions) {
  const expectationRules = toRuleLines(task.expectation)
  const testConditionRules = buildAbstractTestConditionRules(task)
  const improvementHints = dedupeLines(options?.improvementHints?.filter(Boolean).map(toOptimizationHint) ?? [], 8)
  const optimizationSummary = options?.verificationSummary?.trim()
    ? toOptimizationHint(options.verificationSummary)
    : ''
  const genericOptimizationRules = inferGenericOptimizationRules(improvementHints, optimizationSummary)
  const executionChecklist = inferExecutionChecklist(improvementHints, optimizationSummary)
  const improvementConstraints = dedupeLines([
    ...improvementHints.map(buildImprovementConstraint),
    optimizationSummary ? buildImprovementConstraint(optimizationSummary) : '',
  ], 6)
  const optimizationSection = improvementConstraints.length
    ? [
        '',
        ...buildRuleSection('本轮补强约束：', improvementConstraints),
      ]
    : []

  return [
    `任务标题：${task.title}`,
    '',
    '任务背景：',
    task.description,
    '',
    '最终输出要求：',
    '1. 只输出最终内容，不要解释思考过程，不要补充前言，不要使用 Markdown 代码块包裹结果。',
    '2. 先满足字数、格式、字段、数量、顺序、禁用项等硬性限制，再考虑表达优化。',
    '3. 禁止输出模板、占位符、待填写示例、解释说明、候选方案、过程描述或额外包裹文本。',
    '4. 输出前请自行逐条检查；若任一硬性要求未满足，先改写到满足后再输出。',
    '',
    ...buildRuleSection('硬性目标与限制：', expectationRules),
    '',
    ...buildRuleSection('执行边界与验收抽象：', testConditionRules),
    ...optimizationSection,
  ].join('\n')
}

function buildExecutionRequestPrompt(task: StoredTask, promptBody: string, options?: ExecuteTaskOptions) {
  const improvementHints = dedupeLines(options?.improvementHints?.filter(Boolean).map(toOptimizationHint) ?? [], 8)
  const optimizationSummary = options?.verificationSummary?.trim()
    ? toOptimizationHint(options.verificationSummary)
    : ''
  const genericOptimizationRules = inferGenericOptimizationRules(improvementHints, optimizationSummary)
  const executionChecklist = inferExecutionChecklist(improvementHints, optimizationSummary)
  const internalOptimizationSection = genericOptimizationRules.length || executionChecklist.length
    ? [
        '',
        '内部执行要求：',
        '- 以下内容仅用于你在输出前自检和修正，不属于最终结果的一部分。',
        '- 不能在结果中回显这些内部要求，也不能输出任何“正在优化/上一轮/质检发现”等过程性表述。',
        ...buildRuleSection('内部修正规则：', genericOptimizationRules),
        ...(executionChecklist.length
          ? [
              '',
              ...buildRuleSection('内部执行步骤：', executionChecklist),
            ]
          : []),
      ]
    : []

  return [
    '请严格执行下面这份最终可提交的 PE 正文，并直接产出最终可用结果。',
    '你必须把 PE 正文视为最终执行规范；不得改写其含义，不得遗漏硬性要求。',
    '只输出任务最终结果，不要解释，不要回显 PE 正文，不要输出过程性文字。',
    ...internalOptimizationSection,
    '',
    '最终执行 PE 正文：',
    promptBody,
  ].join('\n')
}

export function buildExecutionPrompt(task: StoredTask, options?: ExecuteTaskOptions) {
  return buildExecutionPromptBody(task, options)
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
  const prompt = buildExecutionPromptBody(task, options)
  const requestPrompt = buildExecutionRequestPrompt(task, prompt, options)
  const output = await createChatCompletion({
    model: TEST_OUTPUT_MODEL,
    systemPrompt: '你是 PE 开发平台中的执行模型。你的任务是严格依据用户给出的规则和素材，直接产出最终可用结果。',
    userPrompt: requestPrompt,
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
