import type { Player } from '../../data/types'
import { DisplayPages } from '../common/DisplayPages'
import { RosterList } from './RosterList'
import styles from './DisplayLobbyRoster.module.css'

export function DisplayLobbyRoster({ players, connected }: { players: Player[]; connected: boolean }) {
  return (
    <section className={styles.card} aria-labelledby="lobby-players-title">
      <h2 id="lobby-players-title">Players ({players.length})</h2>
      <DisplayPages label="player list" connected={connected}>
        <RosterList players={players} />
      </DisplayPages>
    </section>
  )
}
