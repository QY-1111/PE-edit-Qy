import express, {
  type Response,
  type NextFunction,
  type Request,
} from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import path from 'node:path'
import tasksRoutes from './routes/tasks.js'

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') })
dotenv.config()

const app: express.Application = express()

app.use(cors())
app.use(express.json({ limit: '25mb' }))
app.use(express.urlencoded({ extended: true, limit: '25mb' }))

app.use('/api/tasks', tasksRoutes)

app.use(
  '/api/health',
  (_req, res: Response): void => {
    res.status(200).json({
      success: true,
      message: 'ok',
    })
  },
)

app.use((error: Error & { type?: string; status?: number; statusCode?: number; body?: unknown }, _req: Request, res: Response, next: NextFunction) => {
  void next

  if (error.type == 'entity.too.large' || error.status == 413 || error.statusCode == 413) {
    res.status(413).json({
      success: false,
      message: '上传内容过大，请减少图片数量或压缩后重试。',
    })
    return
  }

  if (error instanceof SyntaxError && 'body' in error) {
    res.status(400).json({
      success: false,
      message: '请求内容格式错误，请检查提交的数据。',
    })
    return
  }

  res.status(500).json({
    success: false,
    message: error.message || 'Server internal error',
  })
})

app.use((_req, res: Response) => {
  res.status(404).json({
    success: false,
    message: 'API not found',
  })
})

export default app
