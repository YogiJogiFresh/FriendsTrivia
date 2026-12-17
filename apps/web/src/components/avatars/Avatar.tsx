import { isAvatarId } from '@friends-trivia/shared/avatars'
import styles from './Avatar.module.css'

export function Avatar({ id, size = '1.6em', still = false, paused = false }: {
  id?: string
  size?: string
  still?: boolean
  paused?: boolean
}) {
  if (!isAvatarId(id)) return null
  const phase = (id.charCodeAt(0) * 8 + Number(id[1])) * 0.73
  return <span aria-hidden="true" data-avatar={id} className={styles.avatar} style={{
    width: size, height: size, backgroundImage: `url(/avatars/${id}.webp)`,
    animationDelay: `-${phase}s`, animationName: still ? 'none' : undefined,
    animationPlayState: paused ? 'paused' : undefined,
  }} />
}
