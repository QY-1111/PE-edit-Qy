import type { TaskItem } from '@/types/task'

type PromptSource = Pick<TaskItem, 'title' | 'description' | 'expectation' | 'testConditions' | 'testImages'>

function toRuleLines(text: string) {
  return text
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .map((line) => line.replace(/^[-*•]\s*/, '').replace(/^\d+[.)、]\s*/, '').trim())
    .filter(Boolean)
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

function getImageHint(task: PromptSource) {
  return task.testImages.length
    ? `- 测试图片：共 ${task.testImages.length} 张，已随请求一并提供，请结合图片一起完成任务。`
    : '- 测试图片：本次没有附图。'
}

export function buildExecutionTemplatePreview(task: PromptSource) {
  const expectationRules = toRuleLines(task.expectation)
  const testConditionRules = toRuleLines(task.testConditions)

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
    getImageHint(task),
  ].join('\n')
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
