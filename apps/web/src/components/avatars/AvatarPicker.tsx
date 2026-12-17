import { useRef, useState } from 'react'
import { avatars, type AvatarId } from '@friends-trivia/shared/avatars'
import { Button } from '../common'
import { Avatar } from './Avatar'
import styles from './AvatarPicker.module.css'

const ids = Object.keys(avatars) as AvatarId[]

export function AvatarPicker({ disabled }: { disabled: boolean }) {
  const [selected, setSelected] = useState(() => ids[Math.floor(Math.random() * ids.length)]!)
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)

  return (
    <div className={styles.choice}>
      <input type="hidden" name="avatarId" value={selected} />
      <Avatar id={selected} size="3.5rem" />
      <strong>{avatars[selected]}</strong>
      <Button variant="secondary" disabled={disabled} aria-haspopup="dialog" aria-label="Change avatar"
        onClick={() => {
          setOpen(true)
          dialog.current?.showModal()
        }}>Change</Button>
      <dialog ref={dialog} className={styles.dialog} aria-labelledby="avatar-title" onClose={() => setOpen(false)}>
        <div className={styles.header}>
          <div>
            <h2 id="avatar-title">Pick your dog</h2>
            <span>Selected: {avatars[selected]}</span>
          </div>
          <Button variant="ghost" onClick={() => dialog.current?.close()}>Cancel</Button>
        </div>
        <div className={styles.grid}>
          {open && ids.map(id => (
            <button key={id} type="button" aria-label={avatars[id]} title={avatars[id]}
              aria-pressed={selected === id} autoFocus={selected === id} disabled={disabled}
              onClick={() => {
                setSelected(id)
                dialog.current?.close()
              }}>
              <Avatar id={id} size="100%" still={selected !== id} />
              {selected === id && <span aria-hidden="true">&#10003;</span>}
            </button>
          ))}
        </div>
      </dialog>
    </div>
  )
}
