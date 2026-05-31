import test from 'node:test'
import assert from 'node:assert/strict'
import { applyTaskUpdate, buildRunSummary, createTask, createTaskRun, deleteTask, getTaskDetail, listTasks, resolveRunStatus, stopTaskIteration } from './task-store'
import type { StoredTask } from '../types/task'

const baseTask: StoredTask = {
  id: 'task-1',
  title: '原始标题',
  description: '原始背景',
  owner: '产品组',
  status: 'draft',
  priority: 'medium',
  developModel: 'gemini-3.1-pro-preview',
  verifyModel: 'gemini-3.1-pro-preview',
  expectation: '原始预期',
  testConditions: '原始测试条件',
  testImages: ['data:image/png;base64,abc'],
  latestSummary: '原始摘要',
  updatedAt: '2026-05-31T00:00:00.000Z',
  createdAt: '2026-05-31T00:00:00.000Z',
}

test('applyTaskUpdate rejects empty task title', () => {
  assert.throws(
    () => applyTaskUpdate(baseTask, { title: '   ' }),
    /任务标题不能为空/,
  )
})

test('applyTaskUpdate normalizes blank fields to safe defaults', () => {
  const updated = applyTaskUpdate(baseTask, {
    title: '  新标题  ',
    description: '   ',
    owner: '   ',
    developModel: '   ',
    verifyModel: '   ',
    expectation: '   ',
    testConditions: '   ',
    testImages: ['  ', 'data:image/jpeg;base64,xyz'],
    latestSummary: '   ',
  })

  assert.equal(updated.title, '新标题')
  assert.equal(updated.description, '待补充任务背景。')
  assert.equal(updated.owner, '未指定')
  assert.equal(updated.developModel, 'gemini-3.1-pro-preview')
  assert.equal(updated.verifyModel, 'gemini-3.1-pro-preview')
  assert.equal(updated.expectation, '待补充预期目标。')
  assert.equal(updated.testConditions, '待补充测试条件。')
  assert.deepEqual(updated.testImages, ['data:image/jpeg;base64,xyz'])
  assert.equal(updated.latestSummary, '原始摘要')
})

test('resolveRunStatus keeps model verification pass in manual review stage', () => {
  assert.equal(resolveRunStatus('verify', 'pass', 'model'), 'review')
  assert.equal(resolveRunStatus('verify', 'pass', 'manual'), 'completed')
  assert.equal(resolveRunStatus('verify', 'fail', 'manual'), 'draft')
})

test('buildRunSummary distinguishes model pass from manual pass', () => {
  assert.match(buildRunSummary(baseTask, 'verify', 'pass', 'model'), /等待人工审核/)
  assert.match(buildRunSummary(baseTask, 'verify', 'pass', 'manual'), /结果可归档/)
  assert.match(buildRunSummary(baseTask, 'verify', 'fail', 'model'), /自动继续迭代/)
  assert.match(buildRunSummary(baseTask, 'verify', 'fail', 'manual'), /重新执行/)
})

test('listTasks omits heavy test images while task detail keeps them', async () => {
  const created = await createTask({
    title: '列表轻量化测试',
    description: '验证任务列表不返回大图数据。',
    owner: '测试组',
    priority: 'medium',
    developModel: 'gemini-3.1-pro-preview',
    verifyModel: 'gemini-3.1-pro-preview',
    expectation: '列表接口只返回图片数量。',
    testConditions: '详情接口仍保留完整图片。',
    testImages: ['data:image/png;base64,abc', 'data:image/png;base64,xyz'],
  })

  try {
    const tasks = await listTasks({ search: '列表轻量化测试' })
    const item = tasks.find((task) => task.id == created.id)

    assert.ok(item)
    assert.deepEqual(item.testImages, [])
    assert.equal(item.testImageCount, 2)
    assert.equal(item.latestExecutionRunId, null)
    assert.equal(item.latestVerifyRunId, null)

    const detail = await getTaskDetail(created.id)

    assert.ok(detail)
    assert.equal(detail.task.testImageCount, 2)
    assert.deepEqual(detail.task.testImages, ['data:image/png;base64,abc', 'data:image/png;base64,xyz'])
  } finally {
    await deleteTask(created.id)
  }
})

test('execute run starts in background and exposes current PE immediately', async () => {
  const originalFetch = globalThis.fetch
  const originalBaseUrl = process.env.AIHUBMIX_BASE_URL
  const originalApiKey = process.env.AIHUBMIX_API_KEY

  process.env.AIHUBMIX_BASE_URL = 'http://mocked.local'
  process.env.AIHUBMIX_API_KEY = 'mocked-key'

  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [
      {
        message: {
          content: '这是后台执行完成后的最新产物',
        },
      },
    ],
  }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
    },
  })

  const created = await createTask({
    title: '后台执行上屏测试',
    description: '验证执行阶段先上屏当前 PE。',
    owner: '测试组',
    priority: 'medium',
    developModel: 'gemini-3.1-pro-preview',
    verifyModel: 'gemini-3.1-pro-preview',
    expectation: '点击执行后应先看到本轮 PE。',
    testConditions: '后台产物稍后写回。',
    testImages: [],
  })

  try {
    const executionResult = await createTaskRun(created.id, {
      stage: 'prototype',
    })

    assert.ok(executionResult)
    assert.equal(executionResult.run.verdict, 'pending')
    assert.equal(executionResult.run.status, 'pending')
    assert.equal(executionResult.task?.status, 'running')
    assert.match(executionResult.run.output, /正在基于这版 PE 生成首次产物/)
    assert.match(executionResult.run.prompt || '', /点击执行后应先看到本轮 PE/)
    assert.doesNotMatch(executionResult.run.prompt || '', /内部执行要求|最终执行 PE 正文/)

    let detail = await getTaskDetail(created.id)

    for (let attempt = 0; attempt < 10; attempt += 1) {
      if (detail?.task.status == 'review' && detail.runs[0]?.stage == 'prototype' && detail.runs[0]?.output == '这是后台执行完成后的最新产物') {
        break
      }

      await new Promise((resolve) => setTimeout(resolve, 20))
      detail = await getTaskDetail(created.id)
    }

    assert.ok(detail)
    assert.equal(detail.task.status, 'review')
    assert.equal(detail.runs[0]?.stage, 'prototype')
    assert.equal(detail.runs[0]?.status, 'completed')
    assert.equal(detail.runs[0]?.output, '这是后台执行完成后的最新产物')
    assert.equal(detail.task.latestExecutionRunId, detail.runs[0]?.id)
    assert.doesNotMatch(detail.runs[0]?.prompt || '', /内部执行要求|最终执行 PE 正文/)
  } finally {
    globalThis.fetch = originalFetch

    if (originalBaseUrl === undefined) {
      delete process.env.AIHUBMIX_BASE_URL
    } else {
      process.env.AIHUBMIX_BASE_URL = originalBaseUrl
    }

    if (originalApiKey === undefined) {
      delete process.env.AIHUBMIX_API_KEY
    } else {
      process.env.AIHUBMIX_API_KEY = originalApiKey
    }

    await deleteTask(created.id)
  }
})

test('model verify starts in background and updates detail later', async () => {
  const originalFetch = globalThis.fetch
  const originalBaseUrl = process.env.AIHUBMIX_BASE_URL
  const originalApiKey = process.env.AIHUBMIX_API_KEY

  process.env.AIHUBMIX_BASE_URL = 'http://mocked.local'
  process.env.AIHUBMIX_API_KEY = 'mocked-key'

  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [
      {
        message: {
          content: '{"verdict":"pass","summary":"模型校验通过","issues":[]}',
        },
      },
    ],
  }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
    },
  })

  const created = await createTask({
    title: '后台质检测试',
    description: '验证模型质检改为后台执行。',
    owner: '测试组',
    priority: 'medium',
    developModel: 'gemini-3.1-pro-preview',
    verifyModel: 'gemini-3.1-pro-preview',
    expectation: '点击后应立即返回成功。',
    testConditions: '后台应继续推进到通过。',
    testImages: [],
  })

  try {
    await createTaskRun(created.id, {
      stage: 'prototype',
      output: '候选输出',
    })

    const verifyResult = await createTaskRun(created.id, {
      stage: 'verify',
    })

    assert.ok(verifyResult)
    assert.equal(verifyResult.run.verdict, 'pending')
    assert.equal(verifyResult.run.status, 'pending')
    assert.equal(verifyResult.task?.status, 'running')
    assert.equal(verifyResult.run.verifyRound, 1)

    let detail = await getTaskDetail(created.id)

    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (detail?.task.status == 'review' && detail.runs[0]?.stage == 'verify' && detail.runs[0]?.verdict == 'pass') {
        break
      }

      await new Promise((resolve) => setTimeout(resolve, 20))
      detail = await getTaskDetail(created.id)
    }

    assert.ok(detail)
    assert.equal(detail.task.status, 'review')
    assert.equal(detail.runs[0]?.stage, 'verify')
    assert.equal(detail.runs[0]?.verdict, 'pass')
    assert.equal(detail.runs[0]?.status, 'completed')
    assert.equal(detail.runs[0]?.verifyRound, 1)
    assert.match(detail.runs[0]?.output || '', /模型校验通过/)
    assert.equal(detail.task.latestVerifyRunId, detail.runs[0]?.id)
  } finally {
    globalThis.fetch = originalFetch

    if (originalBaseUrl === undefined) {
      delete process.env.AIHUBMIX_BASE_URL
    } else {
      process.env.AIHUBMIX_BASE_URL = originalBaseUrl
    }

    if (originalApiKey === undefined) {
      delete process.env.AIHUBMIX_API_KEY
    } else {
      process.env.AIHUBMIX_API_KEY = originalApiKey
    }

    await deleteTask(created.id)
  }
})

test('stopTaskIteration closes pending verify run and returns task to draft', async () => {
  const originalFetch = globalThis.fetch
  const originalBaseUrl = process.env.AIHUBMIX_BASE_URL
  const originalApiKey = process.env.AIHUBMIX_API_KEY

  process.env.AIHUBMIX_BASE_URL = 'http://mocked.local'
  process.env.AIHUBMIX_API_KEY = 'mocked-key'
  globalThis.fetch = async () => new Promise<Response>(() => {})

  const created = await createTask({
    title: '停止迭代测试',
    description: '验证停止迭代会收口当前 pending 质检。',
    owner: '测试组',
    priority: 'medium',
    developModel: 'gemini-3.1-pro-preview',
    verifyModel: 'gemini-3.1-pro-preview',
    expectation: '停止后不再继续自动迭代。',
    testConditions: 'pending 质检应被标记为已停止。',
    testImages: [],
  })

  try {
    await createTaskRun(created.id, {
      stage: 'prototype',
      output: '候选输出',
    })

    await createTaskRun(created.id, {
      stage: 'verify',
    })

    const stoppedTask = await stopTaskIteration(created.id)

    assert.ok(stoppedTask)
    assert.equal(stoppedTask.status, 'draft')

    const detail = await getTaskDetail(created.id)

    assert.ok(detail)
    assert.equal(detail.task.status, 'draft')
    assert.equal(detail.runs[0]?.stage, 'verify')
    assert.equal(detail.runs[0]?.status, 'failed')
    assert.equal(detail.runs[0]?.verdict, 'fail')
    assert.match(detail.runs[0]?.notes || '', /自动迭代已手动关闭/)
    assert.match(detail.runs[0]?.output || '', /自动迭代已手动停止/)
  } finally {
    globalThis.fetch = originalFetch

    if (originalBaseUrl === undefined) {
      delete process.env.AIHUBMIX_BASE_URL
    } else {
      process.env.AIHUBMIX_BASE_URL = originalBaseUrl
    }

    if (originalApiKey === undefined) {
      delete process.env.AIHUBMIX_API_KEY
    } else {
      process.env.AIHUBMIX_API_KEY = originalApiKey
    }

    await deleteTask(created.id)
  }
})
