import { isAvatarId } from '@friends-trivia/shared/avatars'
import type { VictoryMotion } from '../../lib/victoryMotion'
import styles from './VictoryDog.module.css'

export function VictoryDog({ id, motion, paused, loop = false, size }: {
  id?: string
  motion: VictoryMotion
  paused: boolean
  loop?: boolean
  size: string
}) {
  if (!isAvatarId(id)) return null
  return <span aria-hidden="true" className={styles.dog} data-motion={motion} style={{
    width: size, height: size, backgroundImage: `url(/avatars/victory/${id}.webp)`,
    animationIterationCount: loop ? 'infinite' : 2,
    animationPlayState: paused ? 'paused' : 'running',
  }} />
}
