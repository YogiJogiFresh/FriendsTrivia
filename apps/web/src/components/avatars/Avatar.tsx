import type { CSSProperties } from 'react'
import { isAvatarId } from '@friends-trivia/shared/avatars'
import styles from './Avatar.module.css'

export function AvatarSprite({ id, src, size, motion, className, style, eager }: {
  id?: string
  src: string
  size: string
  motion?: string
  className?: string
  style?: CSSProperties
  eager?: boolean
}) {
  return <span aria-hidden="true" data-avatar={id} className={styles.frame} style={{ width: size, height: size }}>
    <img key={src} src={src} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async"
      className={className} data-motion={motion} style={style}
      onLoad={event => { event.currentTarget.dataset.loaded = 'true' }} />
  </span>
}

export function Avatar({ id, size = '1.6em', still = false, paused = false, eager = false }: {
  id?: string
  size?: string
  still?: boolean
  paused?: boolean
  eager?: boolean
}) {
  if (!isAvatarId(id)) return null
  const phase = (id.charCodeAt(0) * 8 + Number(id[1])) * 0.73
  return <AvatarSprite id={id} size={size} src={`/avatars/${id}.webp`} eager={eager} className={styles.avatar} style={{
    animationDelay: `-${phase}s`, animationName: still ? 'none' : undefined,
    animationPlayState: paused ? 'paused' : undefined,
  }} />
}
