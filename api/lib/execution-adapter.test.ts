import test from 'node:test'
import assert from 'node:assert/strict'
import { buildExecutionPrompt, buildManualVerificationOutput, buildVerificationPrompt, parseVerificationResult, sanitizeModelOutput } from './execution-adapter'

test('buildExecutionPrompt keeps task context but hides image counts and case labels', () => {
  const prompt = buildExecutionPrompt({
    id: 'task-1',
    title: '图文生成测试',
    description: '根据用户上传图片生成小红书配文。',
    owner: '测试组',
    status: 'draft',
    priority: 'high',
    developModel: 'gemini-3.1-pro-preview',
    verifyModel: 'gemini-3.1-pro-preview',
    expectation: '输出必须是合法 JSON。',
    testConditions: '单图时 copywriting 数组长度为 1。',
    testImages: ['data:image/png;base64,abc'],
    latestSummary: '',
    updatedAt: '2026-05-31T00:00:00.000Z',
    createdAt: '2026-05-31T00:00:00.000Z',
  })

  assert.match(prompt, /图文生成测试/)
  assert.match(prompt, /最终输出要求：/)
  assert.match(prompt, /硬性目标与限制：/)
  assert.match(prompt, /1\. 输出必须是合法 JSON。/)
  assert.match(prompt, /执行边界与验收抽象：/)
  assert.match(prompt, /如请求附带图片，仅将图片作为输入素材理解任务/)
  assert.doesNotMatch(prompt, /共 1 张/)
  assert.doesNotMatch(prompt, /请基于以下 PE 任务直接生成最终结果/)
})

test('buildExecutionPrompt keeps only clean submit-ready constraints on screen', () => {
  const prompt = buildExecutionPrompt({
    id: 'task-1',
    title: '图文生成测试',
    description: '根据用户上传图片生成小红书配文。',
    owner: '测试组',
    status: 'draft',
    priority: 'high',
    developModel: 'gemini-3.1-pro-preview',
    verifyModel: 'gemini-3.1-pro-preview',
    expectation: '输出必须是合法 JSON。',
    testConditions: '单图时 copywriting 数组长度为 1。',
    testImages: [],
    latestSummary: '',
    updatedAt: '2026-05-31T00:00:00.000Z',
    createdAt: '2026-05-31T00:00:00.000Z',
  }, {
    verificationSummary: '上一轮未通过，需要进一步收紧标题字数。',
    improvementHints: ['未通过原因：title 长度超限', 'body 语气需要更克制'],
  })

  assert.match(prompt, /本轮补强约束：/)
  assert.match(prompt, /title\s*必须控制在要求上限内/)
  assert.match(prompt, /整体语气和文风必须收紧到目标风格/)
  assert.doesNotMatch(prompt, /质检结论摘要：/)
  assert.doesNotMatch(prompt, /body 语气需要更克制/)
  assert.doesNotMatch(prompt, /上一轮需重点优化/)
  assert.doesNotMatch(prompt, /通用修正规则：/)
  assert.doesNotMatch(prompt, /强制执行步骤：/)
  assert.doesNotMatch(prompt, /本轮收敛要求：/)
})

test('buildExecutionPrompt strips raw case markers from test conditions and verification hints', () => {
  const prompt = buildExecutionPrompt({
    id: 'task-1',
    title: '多图配文测试',
    description: '根据多张图片生成多组图文结果。',
    owner: '测试组',
    status: 'draft',
    priority: 'high',
    developModel: 'gemini-3.1-pro-preview',
    verifyModel: 'gemini-3.1-pro-preview',
    expectation: 'title 4-10 字，body 20-30 字，info_copy 3-6 字。',
    testConditions: '图1 与图2 对应内容都要输出，不同 id 的 title、body、info_copy 字数应具有多样性，而不是都相同。',
    testImages: ['data:image/png;base64,abc', 'data:image/png;base64,def'],
    latestSummary: '',
    updatedAt: '2026-05-31T00:00:00.000Z',
    createdAt: '2026-05-31T00:00:00.000Z',
  }, {
    verificationSummary: '上一轮未通过，需要增强字数多样性并避免 body 过长。',
    improvementHints: ['所有 title 和 info_copy 字数都相同', 'id:1 的 body 长度超限', '不要复述图1内容'],
  })

  assert.match(prompt, /执行边界与验收抽象：/)
  assert.match(prompt, /多条同构内容在满足硬约束的前提下需要保持有效差异/)
  assert.match(prompt, /如请求附带图片，仅将图片作为输入素材理解任务/)
  assert.match(prompt, /本轮补强约束：/)
  assert.doesNotMatch(prompt, /图1|图2|id:1|共 2 张/)
})

test('buildVerificationPrompt truncates oversized verification payload', () => {
  const prompt = buildVerificationPrompt({
    id: 'task-1',
    title: '超长质检',
    description: '用于验证 prompt 压缩。',
    owner: '测试组',
    status: 'draft',
    priority: 'high',
    developModel: 'gemini-3.1-pro-preview',
    verifyModel: 'gemini-3.1-pro-preview',
    expectation: 'E'.repeat(2500),
    testConditions: 'T'.repeat(1800),
    testImages: [],
    latestSummary: '',
    updatedAt: '2026-05-31T00:00:00.000Z',
    createdAt: '2026-05-31T00:00:00.000Z',
  }, 'O'.repeat(9000))

  assert.match(prompt, /预期目标内容过长，已截断/)
  assert.match(prompt, /测试条件内容过长，已截断/)
  assert.match(prompt, /待校验输出中间已省略/)
  assert.ok(prompt.length < 12000)
})

test('sanitizeModelOutput removes markdown fences', () => {
  assert.equal(sanitizeModelOutput('```json\n{"ok":true}\n```'), '{"ok":true}')
  assert.equal(sanitizeModelOutput('plain text'), 'plain text')
})

test('parseVerificationResult reads structured verification json', () => {
  const result = parseVerificationResult('{"verdict":"pass","summary":"满足要求","issues":[]}')

  assert.equal(result.verdict, 'pass')
  assert.equal(result.summary, '满足要求')
  assert.deepEqual(result.issues, [])
})

test('parseVerificationResult deduplicates issues and keeps top five', () => {
  const result = parseVerificationResult('{"verdict":"fail","summary":"仍需优化","issues":["长度超限","长度超限","字段缺失","语气偏营销","格式不合法","出现额外解释","未严格命中目标词"]}')

  assert.equal(result.verdict, 'fail')
  assert.equal(result.summary, '仍需优化')
  assert.deepEqual(result.issues, ['长度超限', '字段缺失', '语气偏营销', '格式不合法', '出现额外解释'])
})

test('parseVerificationResult tolerates wrapped json output', () => {
  const result = parseVerificationResult('结论如下：```json\n{"verdict":"fail","summary":"仍需收紧规则","issues":["长度超限"]}\n```')

  assert.equal(result.verdict, 'fail')
  assert.equal(result.summary, '仍需收紧规则')
  assert.deepEqual(result.issues, ['长度超限'])
})

test('parseVerificationResult degrades to fail when json is malformed', () => {
  const result = parseVerificationResult('校验模型返回：建议继续约束格式。')

  assert.equal(result.verdict, 'fail')
  assert.equal(result.summary, '校验模型返回：建议继续约束格式。')
  assert.deepEqual(result.issues, [])
})

test('buildManualVerificationOutput only keeps verdict and review notes', () => {
  const output = buildManualVerificationOutput(
    {
      id: 'run-1',
      taskId: 'task-1',
      stage: 'iteration',
      verdict: 'pending',
      status: 'completed',
      notes: '候选结果',
      output: '{"copywriting":[]}',
      createdAt: '2026-05-31T00:00:00.000Z',
    },
    'fail',
    '仍需继续压缩文案长度。',
  )

  assert.match(output, /校验结论：未通过/)
  assert.match(output, /引用结果：run-1/)
  assert.match(output, /仍需继续压缩文案长度/)
  assert.doesNotMatch(output, /"copywriting"/)
})
