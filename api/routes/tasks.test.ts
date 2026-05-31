import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import app from '../app'

test('verify run route returns json when createTaskRun throws', async (t) => {
  const server = app.listen(0)
  let taskId = ''

  await once(server, 'listening')
  const address = server.address() as AddressInfo | null

  assert.ok(address)

  const baseUrl = `http://127.0.0.1:${address.port}/api/tasks`
  t.after(async () => {
    if (taskId) {
      await fetch(`${baseUrl}/${taskId}`, {
        method: 'DELETE',
        signal: AbortSignal.timeout(3_000),
      })
    }

    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error)
          return
        }

        resolve()
      })
    })
  })

  const createResponse = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      title: '路由异常兜底测试',
      description: '用于验证异步路由错误处理。',
      developModel: 'gemini-3.1-pro-preview',
      verifyModel: 'gemini-3.1-pro-preview',
      expectation: '先执行再校验。',
      testConditions: '直接发起模型校验会报错。',
      testImages: [],
    }),
    signal: AbortSignal.timeout(3_000),
  })

  assert.equal(createResponse.status, 201)
  const createPayload = await createResponse.json() as {
    data: {
      id: string
      task?: {
        id: string
      }
    }
  }
  taskId = createPayload.data.id || createPayload.data.task?.id || ''
  assert.ok(taskId)

  const response = await fetch(`${baseUrl}/${taskId}/runs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      stage: 'verify',
    }),
    signal: AbortSignal.timeout(3_000),
  })

  assert.equal(response.status, 500)

  const payload = await response.json() as {
    success: boolean
    message: string
  }

  assert.equal(payload.success, false)
  assert.match(payload.message, /请先发起执行/)
})
