import { useEffect, useState } from 'react'
import { isAvatarId, reactionCooldownMs, reactionLifetimeMs, reactions, type Reaction } from '@friends-trivia/shared/avatars'
import { useRoomReactions } from '../../data/hooks/useRoomWatch'
import { AvatarSprite } from './Avatar'
import styles from './Reactions.module.css'

function ReactionSprite({ avatarId, reaction, size }: { avatarId?: string; reaction: Reaction; size: string }) {
  const id = isAvatarId(avatarId) ? avatarId : 'A2'
  const position = reactions.indexOf(reaction) * 100 / (reactions.length - 1)
  return <AvatarSprite id={id} src={`/avatars/reactions/${id}.webp`} size={size} eager
    style={{ objectPosition: `center ${position}%` }} />
}

export function ReactionTray({ avatarId, send }: { avatarId?: string; send?: (reaction: Reaction) => Promise<void> }) {
  const [status, setStatus] = useState<'ready' | 'sending' | 'sent' | 'failed'>('ready')
  useEffect(() => {
    if (status !== 'sent' && status !== 'failed') return
    const timer = setTimeout(() => setStatus('ready'), reactionCooldownMs)
    return () => clearTimeout(timer)
  }, [status])

  async function react(reaction: Reaction) {
    if (!send || status !== 'ready') return
    setStatus('sending')
    try {
      await send(reaction)
      setStatus('sent')
    } catch {
      setStatus('failed')
    }
  }

  return <div role="group" aria-label="React" className={styles.tray}>
    <span role="status">{status === 'failed' ? 'Reaction not confirmed' : status === 'sent' ? 'Reaction sent' : 'React'}</span>
    {reactions.map(reaction => <button type="button" key={reaction} disabled={!send || status !== 'ready'}
      onClick={() => void react(reaction)}>
      <ReactionSprite avatarId={avatarId} reaction={reaction} size="clamp(36px, 7dvh, 60px)" />
      {reaction}
    </button>)}
  </div>
}

const lanes = [8, 92, 24, 76, 16, 84, 32, 68]

export function DisplayReactions({ code, generation, clueId, attempt }: {
  code: string; generation: string; clueId: string; attempt: number
}) {
  const active = useRoomReactions(code, generation, clueId, attempt)
  return <div aria-hidden="true" className={styles.overlay}>
    {active.map(({ id, avatarId, reaction, lane }) =>
      <div key={id} style={{ left: `${lanes[lane]}%`, animationDuration: `${reactionLifetimeMs}ms` }}>
        <ReactionSprite avatarId={avatarId} reaction={reaction} size="clamp(48px, 8vw, 144px)" />
      </div>)}
  </div>
}
