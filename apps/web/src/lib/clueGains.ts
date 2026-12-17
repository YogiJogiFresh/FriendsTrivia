import type { LeaderboardEntry } from '../data/types'

export function finalWinners(entries: LeaderboardEntry[]) {
  const teams = new Map<string, number>()
  if (entries.some(entry => entry.teamName)) {
    for (const entry of entries) {
      const name = entry.teamName ?? 'Unassigned'
      teams.set(name, (teams.get(name) ?? 0) + entry.score)
    }
  }
  const maximum = Math.max(...(teams.size ? teams.values() : entries.map(entry => entry.score)))
  return entries.filter(entry => (teams.get(entry.teamName ?? 'Unassigned') ?? entry.score) === maximum)
}

export function mostGained(entries: LeaderboardEntry[]): LeaderboardEntry[] | undefined {
  const settled = entries.filter(entry => typeof entry.delta === 'number' && Number.isFinite(entry.delta))
  if (!settled.length) return undefined
  const maximum = Math.max(0, ...settled.map(entry => entry.delta!))
  return maximum > 0 ? settled.filter(entry => entry.delta === maximum) : []
}
