import sharp from 'sharp'

type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

interface ChatCompletionOptions {
  model: string
  systemPrompt: string
  userPrompt: string
  images?: string[]
  temperature?: number
  apiKey?: string
  timeoutMs?: number
  maxAttempts?: number
  requestLabel?: string
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>
    }
  }>
  error?: {
    message?: string
  }
}

type ChatMessageContent = string | Array<{ type?: string; text?: string }> | undefined
const RETRYABLE_STATUS_CODES = new Set([408, 409, 425, 429, 500, 502, 503, 504])
const DEFAULT_REQUEST_TIMEOUT_MS = 45_000
const DEFAULT_MAX_REQUEST_ATTEMPTS = 2
const MODEL_IMAGE_MAX_EDGE = 840

function getAiHubMixConfig(overrideApiKey?: string) {
  const baseUrl = process.env.AIHUBMIX_BASE_URL?.trim().replace(/\/$/, '')
  const apiKey = overrideApiKey?.trim() || process.env.AIHUBMIX_API_KEY?.trim()

  if (!baseUrl || !apiKey) {
    throw new Error('缺少 AIHUBMIX_BASE_URL 或 AIHUBMIX_API_KEY，请先配置本地环境变量。')
  }

  return {
    baseUrl,
    apiKey,
  }
}

function normalizeContent(content: ChatMessageContent) {
  if (typeof content == 'string') {
    return content.trim()
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => (part?.type == 'text' ? part.text || '' : ''))
      .join('')
      .trim()
  }

  return ''
}

function shouldRetryStatus(status: number) {
  return RETRYABLE_STATUS_CODES.has(status)
}

function isTransientError(error: unknown) {
  if (!(error instanceof Error)) {
    return false
  }

  return error.name == 'AbortError' || error instanceof TypeError
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function buildModelSpecificOptions(model: string) {
  if (/^doubao-seed-1-8$/i.test(model.trim())) {
    return {
      thinking: {
        type: 'disabled',
      },
    }
  }

  return {}
}

function getOriginalMimeType(image: string) {
  const matched = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/)
  return matched?.[1] || 'image/jpeg'
}

function getSharpOutputFormat(mimeType: string) {
  if (mimeType.includes('png')) {
    return 'png'
  }

  if (mimeType.includes('webp')) {
    return 'webp'
  }

  if (mimeType.includes('gif')) {
    return 'gif'
  }

  return 'jpeg'
}

function getOutputMimeType(format: string) {
  if (format == 'png') {
    return 'image/png'
  }

  if (format == 'webp') {
    return 'image/webp'
  }

  if (format == 'gif') {
    return 'image/gif'
  }

  return 'image/jpeg'
}

async function resizeImageForModel(image: string) {
  if (typeof image != 'string' || !image.startsWith('data:image/')) {
    return image
  }

  const originalMimeType = getOriginalMimeType(image)
  const base64 = image.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '')
  const inputBuffer = Buffer.from(base64, 'base64')
  const source = sharp(inputBuffer, { animated: true })
  const metadata = await source.metadata()

  if (!metadata.width || !metadata.height) {
    return image
  }

  const longestEdge = Math.max(metadata.width, metadata.height)

  if (longestEdge <= MODEL_IMAGE_MAX_EDGE) {
    return image
  }

  const outputFormat = getSharpOutputFormat(originalMimeType)
  const outputMimeType = getOutputMimeType(outputFormat)
  const resizedBuffer = await source
    .resize({
      width: MODEL_IMAGE_MAX_EDGE,
      height: MODEL_IMAGE_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .toFormat(outputFormat)
    .toBuffer()

  return `data:${outputMimeType};base64,${resizedBuffer.toString('base64')}`
}

async function prepareImagesForModel(images: string[]) {
  const nextImages = await Promise.all(
    images.map(async (image) => {
      try {
        return await resizeImageForModel(image)
      } catch {
        return image
      }
    }),
  )

  return nextImages
}

export async function createChatCompletion(options: ChatCompletionOptions) {
  const { baseUrl, apiKey } = getAiHubMixConfig(options.apiKey)
  const userContent: MessagePart[] = [{ type: 'text', text: options.userPrompt }]
  const timeoutMs = Math.max(5_000, options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS)
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_REQUEST_ATTEMPTS)
  const requestLabel = options.requestLabel?.trim() || '模型调用'
  const preparedImages = await prepareImagesForModel(options.images ?? [])

  for (const image of preparedImages) {
    if (typeof image == 'string' && image.startsWith('data:image/')) {
      userContent.push({
        type: 'image_url',
        image_url: {
          url: image,
        },
      })
    }
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: options.model,
          temperature: options.temperature ?? 0.2,
          messages: [
            {
              role: 'system',
              content: options.systemPrompt,
            },
            {
              role: 'user',
              content: userContent,
            },
          ],
          ...buildModelSpecificOptions(options.model),
        }),
        signal: controller.signal,
      })

      const rawText = await response.text()
      const payload = rawText.trim()
        ? JSON.parse(rawText) as ChatCompletionResponse
        : {}

      if (!response.ok) {
        const message = payload.error?.message || `模型调用失败，状态码 ${response.status}`

        if (attempt < maxAttempts && shouldRetryStatus(response.status)) {
          await wait(600 * attempt)
          continue
        }

        throw new Error(message)
      }

      const content = normalizeContent(payload.choices?.[0]?.message?.content)

      if (!content) {
        throw new Error('模型未返回有效内容。')
      }

      return content
    } catch (error) {
      if (attempt < maxAttempts && isTransientError(error)) {
        await wait(600 * attempt)
        continue
      }

      if (error instanceof Error && error.name == 'AbortError') {
        throw new Error(
          `${requestLabel}超时（模型：${options.model}，超时阈值：${Math.round(timeoutMs / 1000)} 秒，已尝试：${attempt}/${maxAttempts} 次），请稍后重试。`,
        )
      }

      throw error
    } finally {
      clearTimeout(timeout)
    }
  }

  throw new Error('模型调用失败，请稍后重试。')
}
