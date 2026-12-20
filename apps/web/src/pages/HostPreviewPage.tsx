import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { Button, TextField } from '../components'
import fields from '../components/common/TextField.module.css'
import { usePacks } from '../data/hooks/usePacks'
import { SPECIAL_DETAILS, type GameState, type SpecialType } from '../data/types'
import { getPack, type ServerPackDetail } from '../lib/apiClient'
import { clueIssue, previewGame, stages } from '../lib/hostPreview'
import { DisplayView } from './DisplayPage'
import { PlayerView } from './PlayPage'
import styles from './HostPreviewPage.module.css'

const presets = [
  ['Full HD', 1920, 1080], ['HD', 1280, 720], ['Laptop', 1366, 768],
  ['Phone', 390, 844], ['Phone landscape', 844, 390],
] as const

interface Scene {
  game: GameState
  phone: boolean
  seat: number
  key: string
}

// Run in the frame's own window so viewport units, media queries and JS measurements agree.
export function PreviewScreen() {
  const [scene, setScene] = useState<Scene>()
  useLayoutEffect(() => {
    if (window.parent === window) return
    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== 'preview') return
      setScene(event.data.scene)
    }
    window.addEventListener('message', receive)
    window.parent.postMessage('preview-ready', location.origin)
    return () => window.removeEventListener('message', receive)
  }, [])
  if (!scene) return null
  return scene.phone ? <PlayerView key={scene.key} game={scene.game} playerId={String(scene.seat)} />
    : <DisplayView key={scene.key} game={scene.game} roomCode={scene.game.room.code} loading={false} error={null} preview />
}

function Viewport({ scene, width, height, fit }: {
  scene: Scene; width: number; height: number; fit: boolean
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const [bounds, setBounds] = useState({ width: 0, height: 0 })
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setBounds(entry.contentRect)
    })
    observer.observe(area.current!)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (status !== 'loading') return
    function ready(event: MessageEvent) {
      if (event.origin === location.origin && event.source === frame.current?.contentWindow && event.data === 'preview-ready')
        setStatus('ready')
    }
    window.addEventListener('message', ready)
    const timeout = window.setTimeout(() => setStatus('failed'), 10000)
    return () => {
      window.removeEventListener('message', ready)
      window.clearTimeout(timeout)
    }
  }, [status])
  useEffect(() => {
    if (status === 'ready') frame.current?.contentWindow?.postMessage({ type: 'preview', scene }, location.origin)
  }, [scene, status])
  const zoom = fit ? Math.min(1, bounds.width / width, bounds.height / height) : 1
  return <>
    <p className={styles.note}>{width} × {height} CSS px at {Math.round(zoom * 100)}% · Simulated players · Silent · Fixed timer</p>
    <div className={styles.viewport} ref={area} style={{ overflow: fit ? 'hidden' : 'auto' }}>
      {status === 'failed' ? <p role="alert">Preview could not load. <Button onClick={() => setStatus('loading')}>Retry</Button></p> :
        <div className={styles.canvas} style={{ width: width * zoom, height: height * zoom }}>
          <iframe ref={frame} title={scene.phone ? 'Player phone preview' : 'Shared Display preview'}
            src="/preview-screen" width={width} height={height} style={{ transform: `scale(${zoom})` }} />
        </div>}
    </div>
  </>
}

function Select({ label, value, change, children }: {
  label: string; value: string | number; change: (value: string) => void; children: React.ReactNode
}) {
  return <label className={fields.field}>
    <span className={fields.label}>{label}</span>
    <select className={fields.input} value={value} onChange={event => change(event.target.value)}>{children}</select>
  </label>
}

function dimensions(width: number, height: number) {
  return { width, height, inputs: { Width: String(width), Height: String(height) }, custom: false }
}

function validSize(value: string) {
  return Number.isInteger(Number(value)) && Number(value) >= 240 && Number(value) <= 3840
}

function Studio({ pack }: { pack: ServerPackDetail }) {
  const [phone, setPhone] = useState(false)
  const [count, setCount] = useState(8)
  const [seat, setSeat] = useState(0)
  const [stage, setStage] = useState(0)
  const [selected, setSelected] = useState('')
  const [effect, setEffect] = useState<SpecialType | ''>('')
  const [hint, setHint] = useState(false)
  const entries = useMemo(() => pack.categories.flatMap(category => category.clues.map(clue => ({
    clue, label: `${category.title} / ${clue.boardValue} / ${clue.prompt}`, issue: clueIssue(clue),
  }))), [pack])
  const ordinary = entries.filter(entry => !entry.clue.finalQuestion)
  const final = entries.find(entry => entry.clue.finalQuestion)
  const eligible = ordinary.filter(entry => !entry.clue.config.link)
  function unavailable([, phase, source]: typeof stages[number]) {
    if (source === 'final' && !final) return 'no Final question'
    if (phase === 'SPECIAL_VOTE' && count < 2) return 'needs two players'
    if (source === 'special' && !eligible.length) return 'needs a non-Link clue'
    if ((source === 'ordinary' || source === 'board') && !ordinary.length) return 'no board clues'
  }
  const [, phase, source] = stages[stage]!
  const intro = phase === 'CLUE_READY'
  const vote = phase === 'SPECIAL_VOTE'
  const choices = source === 'special' ? eligible : source === 'ordinary' ? ordinary : []
  const entry = source === 'final' ? final : choices.find(item => item.clue.id === selected) ?? choices[0]
  const clue = entry?.clue
  const canSpecial = clue && !clue.finalQuestion && !clue.config.link
  const special = !canSpecial ? undefined : vote ? 'forced_player' : effect || (intro ? 'double_points' : undefined)
  const blocked = entry?.issue && !intro && !vote && phase !== 'FINAL_WAGER'
  const scene = blocked ? null : {
    phone, seat, key: JSON.stringify([stage, clue?.id, special, seat, phone]),
    game: previewGame(pack, phase, count, seat, clue, special, hint),
  }
  const incomplete = entries.filter(item => item.issue)
  return <>
    <div className={styles.controls}>
      <Select label="View" value={Number(phone)} change={value => setPhone(value === '1')}>
        <option value="0">Shared Display</option><option value="1">Player phone</option>
      </Select>
      <Select label="Players" value={count} change={value => {
        setCount(Number(value))
        setSeat(Math.min(seat, Number(value) - 1))
        if (value === '1' && vote) setStage(0)
      }}>
        {Array.from({ length: 30 }, (_, i) => <option key={i}>{i + 1}</option>)}
      </Select>
      <Select label="Stage" value={stage} change={value => {
        const next = stages[Number(value)]?.[1]
        if (stages[Number(value)]?.[2] === 'special') {
          if (!eligible.some(item => item.clue.id === selected)) setSelected(eligible[0]?.clue.id ?? '')
        }
        setStage(Number(value))
        if (next === 'SPECIAL_VOTE') setEffect('forced_player')
        if (next === 'CLUE_READY' && !effect) setEffect('double_points')
      }}>
        {stages.map((item, i) => {
          const reason = unavailable(item)
          return <option key={item[0]} value={i} disabled={!!reason}>{item[0]}{reason && ` (${reason})`}</option>
        })}
      </Select>
      {phone && scene && <Select label="Playing as" value={seat} change={value => setSeat(Number(value))}>
        {scene.game.players.map(player => <option key={player.id} value={player.id}>{player.nickname}</option>)}
      </Select>}
      {!!choices.length && <Select label="Clue" value={clue?.id ?? ''} change={setSelected}>
        {choices.map(item => <option key={item.clue.id} value={item.clue.id}>
          {item.issue && 'Incomplete: '}{item.label}
        </option>)}
      </Select>}
      {canSpecial && !vote && <Select label="Special" value={special ?? ''} change={value => setEffect(value as SpecialType | '')}>
        {!intro && <option value="">None</option>}
        {Object.entries(SPECIAL_DETAILS).map(([id, detail]) => <option key={id} value={id}>{detail.name}</option>)}
      </Select>}
      {!!clue?.config.link?.hintDelaySeconds && ['ACCEPTING_ANSWERS', 'FINAL_QUESTION', 'ANSWERS_CLOSED'].includes(phase) &&
        <Select label="Link hint" value={Number(hint)} change={value => setHint(value === '1')}>
          <option value="0">Before hint</option><option value="1">Hint visible</option>
        </Select>}
    </div>
    {!!incomplete.length && <details>
      <summary>{incomplete.length} incomplete {incomplete.length === 1 ? 'clue' : 'clues'}</summary>
      {incomplete.map(item => <p key={item.clue.id}>{item.label}: {item.issue}</p>)}
    </details>}
    {entry?.issue && <p role="status">{entry.issue}. Complete this clue in Pack editor or choose another stage.</p>}
    <Resolution phone={phone} scene={scene} />
  </>
}

function Resolution({ phone, scene }: { phone: boolean; scene: Scene | null }) {
  const [fit, setFit] = useState(true)
  const [sizes, setSizes] = useState([dimensions(1920, 1080), dimensions(390, 844)])
  const size = sizes[Number(phone)]!
  function resize(next: typeof size) {
    setSizes(sizes.map((current, i) => i === Number(phone) ? next : current))
  }
  const preset = presets.findIndex(([, w, h]) => size.width === w && size.height === h)
  return <>
    <div className={styles.controls}>
      <Select label="Resolution" value={size.custom ? -1 : preset} change={value => {
        const option = presets[Number(value)]
        if (option) resize(dimensions(option[1], option[2]))
        else resize({ ...size, custom: true })
      }}>
        {presets.map(([name, w, h], i) => <option key={name} value={i}>{name} ({w} × {h})</option>)}
        <option value="-1">Custom</option>
      </Select>
      {(['Width', 'Height'] as const).map(axis => <TextField key={axis} label={axis} type="number"
        min={240} max={3840} value={size.inputs[axis]} error={validSize(size.inputs[axis]) ? undefined : 'Use 240–3840 whole pixels.'}
        onChange={event => {
          const inputs = { ...size.inputs, [axis]: event.target.value }
          const valid = validSize(inputs.Width) && validSize(inputs.Height)
          resize({ ...size, inputs, custom: true, width: valid ? Number(inputs.Width) : size.width,
            height: valid ? Number(inputs.Height) : size.height })
        }} />)}
      <div className={styles.zoom} role="group" aria-label="Preview scale">
        <Button variant={fit ? 'primary' : 'secondary'} aria-pressed={fit} onClick={() => setFit(true)}>Fit</Button>
        <Button variant={!fit ? 'primary' : 'secondary'} aria-pressed={!fit} onClick={() => setFit(false)}>100%</Button>
      </div>
    </div>
    {scene && <Viewport scene={scene} width={size.width} height={size.height} fit={fit} />}
  </>
}

function PackSelector() {
  const packs = usePacks()
  const [id, setId] = useState('')
  const [pack, setPack] = useState<ServerPackDetail>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!id) return
    let cancelled = false
    getPack(id).then(detail => {
      if (detail.status === 'archived') throw new Error('This pack has been archived.')
      if (!cancelled) setPack(detail)
    }).catch((reason: Error) => {
      if (!cancelled) setError(reason.message)
    })
    return () => { cancelled = true }
  }, [id])
  if (packs.loading) return <p role="status">Loading packs…</p>
  if (packs.error || error) return <p role="alert">{packs.error || error} <Button onClick={() => {
    setId('')
    setError('')
    packs.refetch()
  }}>Reload packs</Button></p>
  if (!packs.data?.length) return <p>Save a pack in Pack editor to preview it here.</p>
  return <section className={styles.studio}>
    <div className={styles.title}>
      <h1>Preview</h1>
      <Select label="Saved pack" value={id} change={value => { setPack(undefined); setId(value) }}>
        <option value="">Choose a pack</option>
        {packs.data.map(item => <option key={item.id} value={item.id}>{item.title}{item.status === 'draft' && ' (Draft)'}</option>)}
      </Select>
    </div>
    {pack ? <Studio key={pack.id} pack={pack} /> : id ? <p role="status">Loading pack…</p> :
      <p>Choose a saved pack to see the Shared Display or a player’s phone without starting a game.</p>}
  </section>
}

export function HostPreviewPage() {
  const unlocked = useOutletContext<boolean>()
  return unlocked ? <PackSelector /> : null
}
