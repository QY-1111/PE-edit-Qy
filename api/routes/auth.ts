import { Router, type Request, type Response } from 'express'

const router = Router()

router.post('/register', async (req: Request, res: Response): Promise<void> => {
  res.status(501).json({
    success: false,
    message: `当前项目未启用认证模块，无法注册。来源：${req.path}`,
  })
})

router.post('/login', async (req: Request, res: Response): Promise<void> => {
  res.status(501).json({
    success: false,
    message: `当前项目未启用认证模块，无法登录。来源：${req.path}`,
  })
})

router.post('/logout', async (req: Request, res: Response): Promise<void> => {
  res.status(501).json({
    success: false,
    message: `当前项目未启用认证模块，无法退出。来源：${req.path}`,
  })
})

export default router
