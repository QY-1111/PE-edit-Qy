import { Router, type NextFunction, type Request, type Response } from 'express'
import {
  createTask,
  deleteTask,
  createTaskRun,
  getTaskDetail,
  getTaskRun,
  listTasks,
  stopTaskIteration,
  updateTask,
} from '../lib/task-store.js'
import type { CreateRunInput, CreateTaskInput, TaskPriority, TaskStatus, UpdateTaskInput } from '../types/task.js'

const router = Router()

type AsyncRouteHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>

function asyncHandler(handler: AsyncRouteHandler) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res, next).catch(next)
  }
}

router.get('/', asyncHandler(async (req: Request, res: Response) => {
  const tasks = await listTasks({
    status: typeof req.query.status == 'string' ? (req.query.status as TaskStatus | '') : '',
    priority: typeof req.query.priority == 'string' ? (req.query.priority as TaskPriority | '') : '',
    search: typeof req.query.search == 'string' ? req.query.search : '',
  })

  res.status(200).json({
    success: true,
    data: tasks,
    message: '任务列表获取成功',
  })
}))

router.get('/:taskId/runs/:runId', asyncHandler(async (req: Request, res: Response) => {
  const payload = await getTaskRun(req.params.taskId, req.params.runId)

  if (!payload) {
    res.status(404).json({
      success: false,
      message: '未找到对应的任务运行记录',
    })
    return
  }

  res.status(200).json({
    success: true,
    data: payload,
    message: '运行记录获取成功',
  })
}))

router.get('/:taskId', asyncHandler(async (req: Request, res: Response) => {
  const detail = await getTaskDetail(req.params.taskId)

  if (!detail) {
    res.status(404).json({
      success: false,
      message: '未找到对应任务',
    })
    return
  }

  res.status(200).json({
    success: true,
    data: detail,
    message: '任务详情获取成功',
  })
}))

router.post('/', asyncHandler(async (req: Request<unknown, unknown, CreateTaskInput>, res: Response) => {
  const { title, description, owner, priority, developModel, verifyModel, expectation, testConditions, testImages } = req.body

  if (!title?.trim()) {
    res.status(400).json({
      success: false,
      message: '任务标题不能为空',
    })
    return
  }

  const task = await createTask({
    title: title.trim(),
    description: description?.trim() || '待补充任务背景。',
    owner: owner?.trim() || '未指定',
    priority: priority || 'medium',
    developModel: developModel?.trim() || 'gemini-3.1-pro-preview',
    verifyModel: verifyModel?.trim() || 'gemini-3.1-pro-preview',
    expectation: expectation?.trim() || '待补充预期目标。',
    testConditions: testConditions?.trim() || '待补充测试条件。',
    testImages: Array.isArray(testImages) ? testImages.filter((item) => typeof item == 'string' && item.trim()) : [],
  })

  res.status(201).json({
    success: true,
    data: task,
    message: '任务创建成功',
  })
}))

router.patch('/:taskId', asyncHandler(async (req: Request<{ taskId: string }, unknown, UpdateTaskInput>, res: Response) => {
  if (typeof req.body.title == 'string' && !req.body.title.trim()) {
    res.status(400).json({
      success: false,
      message: '任务标题不能为空',
    })
    return
  }

  const task = await updateTask(req.params.taskId, req.body)

  if (!task) {
    res.status(404).json({
      success: false,
      message: '更新失败，任务不存在',
    })
    return
  }

  res.status(200).json({
    success: true,
    data: task,
    message: '任务更新成功',
  })
}))

router.post('/:taskId/stop-iteration', asyncHandler(async (req: Request<{ taskId: string }>, res: Response) => {
  const task = await stopTaskIteration(req.params.taskId)

  if (!task) {
    res.status(404).json({
      success: false,
      message: '关闭失败，任务不存在',
    })
    return
  }

  res.status(200).json({
    success: true,
    data: task,
    message: '已关闭当前任务的自动迭代',
  })
}))

router.delete('/:taskId', asyncHandler(async (req: Request<{ taskId: string }>, res: Response) => {
  const deleted = await deleteTask(req.params.taskId)

  if (!deleted) {
    res.status(404).json({
      success: false,
      message: '删除失败，任务不存在',
    })
    return
  }

  res.status(200).json({
    success: true,
    data: { id: req.params.taskId },
    message: '任务已删除',
  })
}))

router.post('/:taskId/runs', asyncHandler(async (req: Request<{ taskId: string }, unknown, CreateRunInput>, res: Response) => {
  if (!req.body.stage) {
    res.status(400).json({
      success: false,
      message: '执行阶段不能为空',
    })
    return
  }

  const payload = await createTaskRun(req.params.taskId, req.body)

  if (!payload?.task) {
    res.status(404).json({
      success: false,
      message: '记录执行失败，任务不存在',
    })
    return
  }

  res.status(201).json({
    success: true,
    data: payload,
    message: '执行记录已保存',
  })
}))

export default router
