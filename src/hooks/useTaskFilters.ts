import { create } from 'zustand'
import type { TaskFilters, TaskStatus } from '@/types/task'

interface TaskFiltersStore extends TaskFilters {
  setSearch: (search: string) => void
  setStatus: (status: TaskStatus | 'all') => void
  reset: () => void
}

const initialState: TaskFilters = {
  search: '',
  status: 'all',
}

export const useTaskFilters = create<TaskFiltersStore>((set) => ({
  ...initialState,
  setSearch: (search) => set({ search }),
  setStatus: (status) => set({ status }),
  reset: () => set(initialState),
}))
