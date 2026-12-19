import type { CSSProperties, ReactNode } from 'react'
import type { AnswerBreakdown, LeaderboardEntry } from '../../data/types'
import { Leaderboard } from './Leaderboard'
import { DisplayPages } from '../common/DisplayPages'
import styles from './RoundResults.module.css'

const choiceColors = [
  '--category-accent-1', '--category-accent-2', '--category-accent-3',
  '--category-accent-4', '--category-accent-5', '--category-accent-6',
  '--color-danger', '--color-success', '--color-text',
]

// Repeat the player on continuation rows when an answer has many explicit line breaks.
function answerRows(answer: string | null, paged: boolean) {
  if (!paged || !answer) return [answer]
  const lines = answer.split(/\r\n?|\n/)
  const rows: string[] = []
  for (let i = 0; i < lines.length; i += 6) rows.push(lines.slice(i, i + 6).join('\n'))
  return rows
}

export function RoundResults({ entries, breakdown, display }: {
  entries: LeaderboardEntry[]
  breakdown?: AnswerBreakdown
  display?: { summary: ReactNode; connected: boolean }
}) {
  const answers = breakdown ? (
      <section className={styles.section} aria-label="Answer breakdown">
        <h2>{breakdown.kind === 'multiple-choice' ? 'Answer choices' : 'Player answers'}</h2>
        {breakdown.total === 0 ? <p>No eligible players for this clue.</p> : breakdown.kind === 'multiple-choice' ? display ? (
          <ul className={styles.choiceBars} aria-label="Answer choice percentages and player counts">
            {breakdown.choices.map((choice, index) => <li key={index} className={styles.choiceRow}
              style={{ '--choice-color': index === breakdown.choices.length - 1
                ? 'var(--color-text-muted)' : `var(${choiceColors[index % choiceColors.length]})` } as CSSProperties}>
              <span className={styles.choiceLabel}>{choice.label}</span>
              <div className={styles.choiceTrack}>
                <span className={styles.choiceFill} style={{ width: `${choice.percentage}%` }} />
                <span className={styles.choicePercentage}>{choice.percentage}%</span>
              </div>
              <span className={styles.choiceCount} aria-label={`${choice.count} players`}>{choice.count}</span>
            </li>)}
          </ul>
        ) : <>
          <p>Percentage of all {breakdown.total} eligible players. Rounded to whole percentages.</p>
          <table className={styles.table}>
            <thead><tr><th scope="col">Answer</th><th scope="col">Players</th><th scope="col">Percent</th></tr></thead>
            <tbody>{breakdown.choices.map((choice, index) => <tr key={index}>
              <th scope="row">{choice.label}</th><td>{choice.count}</td><td>{choice.percentage}%</td>
            </tr>)}</tbody>
          </table>
        </> : <table className={[styles.table, styles.textAnswers].join(' ')}>
          <thead><tr><th scope="col">Player</th><th scope="col">Submitted answer</th></tr></thead>
          <tbody>{breakdown.responses.map(response => answerRows(response.answer, !!display).map((answer, index) => (
            <tr key={`${response.playerId}:${index}`}>
              <th scope="row">{response.nickname}{index > 0 && ' (continued)'}</th>
              <td>{answer === null ? <em>No answer</em> : answer}</td>
            </tr>
          )))}</tbody>
        </table>}
      </section>
  ) : null
  const standings = (
    <section className={styles.section} aria-label="Leaderboard">
      {!display && <h2>Leaderboard</h2>}
      <Leaderboard entries={entries} paged={!!display} />
    </section>
  )
  if (display) return (
    <DisplayPages label="results" {...display} secondary={answers} centerStandings>
      {standings}
    </DisplayPages>
  )
  return <div className={styles.results}>{answers}{standings}</div>
}
