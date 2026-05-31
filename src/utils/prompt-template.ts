import type { TaskItem } from '@/types/task'

type PromptSource = Pick<TaskItem, 'title' | 'description' | 'expectation' | 'testConditions' | 'testImages'>

const legacyExecutionPromptMarkers = [
  /请基于以下 PE 任务直接生成最终结果/u,
  /通用修正规则：/u,
  /强制执行步骤：/u,
  /本轮收敛要求：/u,
  /内部执行要求：/u,
  /最终执行 PE 正文：/u,
]

function toRuleLines(text: string) {
  return text
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .map((line) => line.replace(/^[-*•]\s*/, '').replace(/^\d+[.)、]\s*/, '').trim())
    .filter(Boolean)
}

function dedupeLines(lines: string[]) {
  const seen = new Set<string>()

  return lines.filter((line) => {
    const normalized = line.trim().toLowerCase()

    if (!normalized || seen.has(normalized)) {
      return false
    }

    seen.add(normalized)
    return true
  })
}

function stripCaseSpecificReferences(text: string) {
  return text
    .replace(/图\s*\d+/giu, '输入图片')
    .replace(/第\s*\d+\s*张/giu, '输入图片')
    .replace(/\bid\s*[:：]?\s*[a-z0-9_-]+\b/giu, '相关条目')
    .replace(/单图(?:情况)?下?/gu, '对应输入规模下')
    .replace(/多图(?:情况)?下?/gu, '对应输入规模下')
    .replace(/首图|封面图/gu, '输入图片')
    .replace(/\s+/g, ' ')
    .trim()
}

function buildAbstractTestConditionRules(task: PromptSource) {
  const rules: string[] = []

  for (const line of toRuleLines(task.testConditions)) {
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

function buildRuleSection(title: string, lines: string[]) {
  if (!lines.length) {
    return [title, '- 暂无补充内容。']
  }

  return [
    title,
    ...lines.map((line, index) => `${index + 1}. ${line}`),
  ]
}

export function buildExecutionTemplatePreview(task: PromptSource) {
  const expectationRules = toRuleLines(task.expectation)
  const testConditionRules = buildAbstractTestConditionRules(task)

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
  ].join('\n')
}

export function resolveExecutionPromptForDisplay(task: PromptSource, prompt?: string) {
  const trimmed = prompt?.trim()

  if (!trimmed) {
    return buildExecutionTemplatePreview(task)
  }

  const isLegacyOrInternalPrompt = legacyExecutionPromptMarkers.some((pattern) => pattern.test(trimmed))

  if (isLegacyOrInternalPrompt || !trimmed.includes('最终输出要求：')) {
    return buildExecutionTemplatePreview(task)
  }

  return trimmed
}

export function buildVerificationTemplatePreview(task: PromptSource) {
  return [
    '请作为 PE 校验模型，对以下结果做通过性判断。',
    '如果有任何一条硬性要求未满足，必须判定为 fail。',
    'issues 必须具体、可执行、互不重复，优先指出格式、字数、字段、禁用项、精确匹配等阻断问题，最多返回 5 条。',
    '请只返回合法 JSON，不要补充解释，结构必须如下：',
    '{"verdict":"pass|fail","summary":"一句话总结","issues":["问题1","问题2"]}',
    '',
    `任务标题：${task.title}`,
    '',
    '预期目标：',
    task.expectation,
    '',
    '测试条件：',
    task.testConditions,
    '',
    '待校验输出：',
    '{{candidate_output}}',
  ].join('\n')
}
