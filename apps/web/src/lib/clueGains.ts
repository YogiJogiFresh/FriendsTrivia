import type { LeaderboardEntry } from '../data/types'

export function mostGained(entries: LeaderboardEntry[]): LeaderboardEntry[] | undefined {
  const settled = entries.filter(entry => typeof entry.delta === 'number' && Number.isFinite(entry.delta))
  if (!settled.length) return undefined
  const maximum = Math.max(0, ...settled.map(entry => entry.delta!))
  return maximum > 0 ? settled.filter(entry => entry.delta === maximum) : []
}
