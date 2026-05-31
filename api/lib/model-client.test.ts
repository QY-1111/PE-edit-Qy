import test from 'node:test'
import assert from 'node:assert/strict'
import { createChatCompletion } from './model-client'

test('createChatCompletion reports timeout with request context', async () => {
  const originalFetch = globalThis.fetch
  const originalBaseUrl = process.env.AIHUBMIX_BASE_URL
  const originalApiKey = process.env.AIHUBMIX_API_KEY

  try {
    process.env.AIHUBMIX_BASE_URL = 'https://example.com'
    process.env.AIHUBMIX_API_KEY = 'test-key'

    globalThis.fetch = async () => {
      const error = new Error('timed out')
      error.name = 'AbortError'
      throw error
    }

    await assert.rejects(
      createChatCompletion({
        model: 'gemini-3.1-pro-preview',
        systemPrompt: 'system',
        userPrompt: 'user',
        timeoutMs: 60_000,
        maxAttempts: 2,
        requestLabel: '模型校验',
      }),
      /模型校验超时（模型：gemini-3\.1-pro-preview，超时阈值：60 秒，已尝试：2\/2 次），请稍后重试。/,
    )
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
  }
})
