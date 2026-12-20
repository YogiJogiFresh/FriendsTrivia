import { useRef, useState } from 'react'
import { avatars, isAvatarId, type AvatarId } from '@friends-trivia/shared/avatars'
import { Button } from '../common'
import { Avatar, AvatarSprite } from './Avatar'
import previews from './picker.webp'
import styles from './AvatarPicker.module.css'

const ids = Object.keys(avatars).sort() as AvatarId[]

export function AvatarPicker({ disabled, initialAvatarId }: { disabled: boolean; initialAvatarId?: string | null }) {
  const [selected, setSelected] = useState(() => initialAvatarId === undefined
    ? ids[Math.floor(Math.random() * ids.length)]!
    : isAvatarId(initialAvatarId) ? initialAvatarId : undefined)
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const label = selected ? avatars[selected] : 'No avatar'

  return (
    <div className={styles.choice}>
      {selected && <input type="hidden" name="avatarId" value={selected} />}
      <Avatar id={selected} size="3.5rem" eager />
      <strong>{label}</strong>
      <Button variant="secondary" disabled={disabled} aria-haspopup="dialog" aria-label="Change avatar"
        onClick={() => {
          setOpen(true)
          dialog.current?.showModal()
        }}>Change</Button>
      <dialog ref={dialog} className={styles.dialog} aria-labelledby="avatar-title" onClose={() => setOpen(false)}>
        <div className={styles.header}>
          <div>
            <h2 id="avatar-title">Pick your dog</h2>
            <span>Selected: {label}</span>
          </div>
          <Button variant="ghost" onClick={() => dialog.current?.close()}>Cancel</Button>
        </div>
        <div className={styles.grid} onError={event => {
          if (event.target instanceof HTMLImageElement && event.target.getAttribute('src') === previews) setPreviewFailed(true)
        }}>
          {open && ids.map((id, index) => (
            <button key={id} type="button" aria-label={avatars[id]} title={avatars[id]}
              aria-pressed={selected === id} autoFocus={selected === id} disabled={disabled}
              onClick={() => {
                setSelected(id)
                dialog.current?.close()
              }}>
              {selected === id || previewFailed ? <Avatar id={id} size="100%" eager={selected === id} still={selected !== id} /> :
                <AvatarSprite id={id} src={previews} size="100%" style={{ objectPosition: `${index * 100 / (ids.length - 1)}% center` }} />}
              {selected === id && <span aria-hidden="true">&#10003;</span>}
            </button>
          ))}
        </div>
      </dialog>
    </div>
  )
}
