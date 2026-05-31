import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import Home from '@/pages/Home'
import ResultDetailPage from '@/pages/ResultDetailPage'
import TaskWorkspacePage from '@/pages/TaskWorkspacePage'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/tasks/:taskId" element={<TaskWorkspacePage />} />
        <Route path="/tasks/:taskId/result/:runId" element={<ResultDetailPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
