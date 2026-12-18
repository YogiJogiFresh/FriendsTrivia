import { SPECIAL_DETAILS, type Clue } from '../../data/types'
import styles from './SpecialIntro.module.css'

export function SpecialIntro({ clue }: { clue: Clue }) {
  const { special, value, timerSeconds } = clue
  if (!special) return null
  const points = `${value.toLocaleString()} points`
  return (
    <section className={styles.intro} aria-labelledby="special-title">
      <h1 id="special-title">{SPECIAL_DETAILS[special].name}</h1>
      {special === 'double_points' && (
        <p>Every point you earn counts twice. For example, {value.toLocaleString()} points become <strong>{(value * 2).toLocaleString()} points</strong>.</p>
      )}
      {special === 'double_or_nothing' && (
        <p>Earn double points. If you score zero or don’t answer, you <strong>lose {points}</strong>.</p>
      )}
      {special === 'speed_round' && (
        <p>Less time to answer! You have <strong>{timerSeconds} seconds</strong>.</p>
      )}
      {special === 'forced_player' && (
        <p>Vote for someone else to answer. {clue.type === 'price-slider' ? 'They need the exact price. ' : ''}
          If they get it right, they earn <strong>{points}</strong>. If they miss, everyone else earns <strong>{points}</strong>.</p>
      )}
      <small>Waiting for the host to start {special === 'forced_player' ? 'voting' : 'the question'}.</small>
    </section>
  )
}
