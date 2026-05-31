export const bentoShellClassName =
  'border border-white/[0.05] bg-[linear-gradient(180deg,rgba(9,14,26,0.96),rgba(5,9,18,0.92))] shadow-[inset_0_1px_0_rgba(255,255,255,0.03),0_30px_90px_rgba(0,0,0,0.42)] backdrop-blur-2xl'

export const bentoCardClassName =
  'rounded-[28px] border border-white/[0.05] bg-[linear-gradient(180deg,rgba(10,16,28,0.94),rgba(5,10,20,0.9))] shadow-[inset_0_1px_0_rgba(255,255,255,0.03),0_22px_70px_rgba(0,0,0,0.36)]'

export const bentoInnerCardClassName =
  'rounded-[24px] border border-white/[0.04] bg-[linear-gradient(180deg,rgba(13,19,34,0.9),rgba(8,13,24,0.86))] shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]'

export const bentoFieldClassName =
  'w-full rounded-[20px] border border-white/[0.05] bg-white/[0.035] px-4 py-3 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-cyan-300/20 focus:bg-white/[0.05] focus:ring-2 focus:ring-cyan-300/10'

export function getToneClass(tone: 'slate' | 'emerald' | 'amber' | 'rose' | 'neutral' | 'sky') {
  if (tone == 'emerald') {
    return 'bg-emerald-400/10 text-emerald-200'
  }

  if (tone == 'amber') {
    return 'bg-amber-400/10 text-amber-200'
  }

  if (tone == 'rose') {
    return 'bg-rose-400/10 text-rose-200'
  }

  if (tone == 'sky') {
    return 'bg-cyan-400/10 text-cyan-200'
  }

  return 'bg-slate-800/90 text-slate-200'
}
