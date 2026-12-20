import { isAvatarId } from '@friends-trivia/shared/avatars'
import type { VictoryMotion } from '../../lib/victoryMotion'
import { AvatarSprite } from './Avatar'
import styles from './VictoryDog.module.css'

export function VictoryDog({ id, motion, paused, loop = false, size }: {
  id?: string
  motion: VictoryMotion
  paused: boolean
  loop?: boolean
  size: string
}) {
  if (!isAvatarId(id)) return null
  return <AvatarSprite size={size} src={`/avatars/victory/${id}.webp`} motion={motion} className={styles.dog} style={{
    animationIterationCount: loop ? 'infinite' : 2,
    animationPlayState: paused ? 'paused' : 'running',
  }} />
}
