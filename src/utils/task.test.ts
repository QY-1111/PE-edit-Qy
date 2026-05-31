import test from 'node:test'
import assert from 'node:assert/strict'
import { getNextExecutionStage, getRunRoundLabel, getTaskMetrics } from './task'

test('getTaskMetrics returns grouped counts', () => {
  const metrics = getTaskMetrics([
    { status: 'draft' },
    { status: 'review' },
    { status: 'review' },
    { status: 'iterating' },
    { status: 'completed' },
    { status: 'failed' },
  ] as never[])

  assert.equal(metrics.total, 6)
  assert.equal(metrics.draft, 1)
  assert.equal(metrics.review, 2)
  assert.equal(metrics.iterating, 1)
  assert.equal(metrics.completed, 1)
  assert.equal(metrics.failed, 1)
})

test('getNextExecutionStage stays on prototype until latest execution has verify result', () => {
  assert.equal(getNextExecutionStage([]), 'prototype')
  assert.equal(
    getNextExecutionStage([
      {
        id: 'run-1',
        taskId: 'task-1',
        stage: 'prototype',
        output: 'demo',
        verdict: 'pending',
        status: 'completed',
        notes: 'demo',
        createdAt: '2026-05-31T00:00:00.000Z',
      },
    ]),
    'prototype',
  )
  assert.equal(
    getNextExecutionStage([
      {
        id: 'run-1',
        taskId: 'task-1',
        stage: 'prototype',
        output: 'demo',
        verdict: 'pending',
        status: 'completed',
        notes: 'demo',
        createdAt: '2026-05-31T00:00:00.000Z',
      },
      {
        id: 'run-v1',
        taskId: 'task-1',
        stage: 'verify',
        output: 'ok',
        verdict: 'fail',
        status: 'completed',
        notes: 'demo',
        sourceRunId: 'run-1',
        createdAt: '2026-05-31T00:01:00.000Z',
      },
    ]),
    'iteration',
  )
})

test('getRunRoundLabel formats verify and iteration rounds', () => {
  assert.equal(getRunRoundLabel({
    id: 'run-v',
    taskId: 'task-1',
    stage: 'verify',
    output: 'demo',
    verdict: 'pending',
    status: 'pending',
    notes: 'demo',
    verifyRound: 3,
    createdAt: '2026-05-31T00:00:00.000Z',
  }), '第 3 轮校验')

  assert.equal(getRunRoundLabel({
    id: 'run-i',
    taskId: 'task-1',
    stage: 'iteration',
    output: 'demo',
    verdict: 'pending',
    status: 'completed',
    notes: 'demo',
    iterationRound: 2,
    createdAt: '2026-05-31T00:00:00.000Z',
  }), '第 2 轮自动迭代')
})
