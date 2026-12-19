import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from './Button'
import { displayPages, pageCount } from '../../lib/displayPages'
import styles from './DisplayPages.module.css'

interface Props {
  label: string
  children: ReactNode
  summary?: ReactNode
  secondary?: ReactNode
  connected: boolean
  wide?: boolean
  centerStandings?: boolean
}

function unusedWidth(flow: HTMLElement) {
  // One section fragment per occupied CSS column. Relative positions exclude page translations.
  const columns = flow.firstElementChild?.getClientRects()
  if (!columns?.length) return 0
  const frame = flow.getBoundingClientRect()
  const columnWidth = columns[0]!.width + 2 * (columns[0]!.left - frame.left)
  return Math.max(0, pageCount(flow) * frame.width - columns.length * columnWidth)
}

export function DisplayPages({ label, children, summary, secondary, connected, wide, centerStandings }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState(() => displayPages(0, 1, secondary ? 1 : 0, !!secondary))
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [hidden, setHidden] = useState(false)
  const current = Math.min(index, pages.length - 1)

  useLayoutEffect(() => {
    const element = root.current!
    const [intro, main, extra] = element.querySelectorAll<HTMLElement>('[data-flow]')
    const measure = () => {
      if (!intro || !main || !element.clientWidth || !element.clientHeight) return
      // Try the complete screen before reserving space for navigation. CSS
      // columns fragment the actual rows, including wrapped names and answers.
      const layout = (controls: boolean) => {
        element.dataset.controls = String(controls)
        element.dataset.separate = 'false'
        element.dataset.paired = 'false'
        // Price labels already depend on chart width. Keep its column width
        // stable when the chart switches between connectors and a dense list.
        if (wide && !main.querySelector('[data-price-header]')) {
          element.dataset.single = 'true'
          element.dataset.single = String(pageCount(main) === 1)
        } else element.dataset.single = 'false'
        const separate = intro.offsetHeight > element.clientHeight * 0.45 &&
          (main.clientHeight < 120 || pageCount(main) > 1 || !!extra)
        element.dataset.separate = String(separate)
        let paired = false
        if (extra && element.clientWidth >= 800) {
          element.dataset.paired = 'true'
          paired = pageCount(main) === 1 && pageCount(extra) === 1
          element.dataset.paired = String(paired)
        }
        return displayPages(separate ? pageCount(intro) : 0, pageCount(main), extra ? pageCount(extra) : 0, paired,
          centerStandings ? unusedWidth(main) : 0, centerStandings && paired && extra ? unusedWidth(extra) : 0)
      }
      const full = layout(false)
      const next = full.length > 1 ? layout(true) : full
      setPages(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
      setIndex(previous => Math.min(previous, next.length - 1))
    }
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    })
    observer.observe(element)
    element.querySelectorAll('img, li, tr, [data-price-label]').forEach(row => observer.observe(row))
    document.fonts?.addEventListener('loadingdone', measure)
    measure()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      document.fonts?.removeEventListener('loadingdone', measure)
    }
  }, [children, summary, secondary, wide, centerStandings])

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const preference = () => setPaused(motion.matches)
    const visibility = () => setHidden(document.hidden)
    preference()
    visibility()
    motion.addEventListener('change', preference)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      motion.removeEventListener('change', preference)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])

  useEffect(() => {
    if (pages.length < 2 || paused || hidden || !connected) return
    const timer = window.setTimeout(() => setIndex((current + 1) % pages.length), 10_000)
    return () => window.clearTimeout(timer)
  }, [pages, current, paused, hidden, connected])

  const page = pages[current]!
  const section = secondary && page.summary === undefined && pages.length > 1 &&
    (page.secondary === undefined ? 'Leaderboard' : page.primary === undefined ? 'Answers' : null)
  function panel(content: ReactNode, offset: number | undefined, className: string, shift = 0) {
    return <div className={className} inert={offset === undefined} style={shift ? { translate: `${shift}px` } : undefined}>
      <div data-flow="" className={styles.flow} style={{ transform: `translateX(-${(offset ?? 0) * 100}%)` }}>
        {content}
      </div>
    </div>
  }
  return (
    <div className={styles.pages} ref={root} data-wide={wide}>
      {panel(summary, pages[0]?.summary === undefined ? 0 : page.summary, styles.summary)}
      {panel(children, page.primary, styles.primary, page.primaryShift)}
      {secondary && panel(secondary, page.secondary, styles.secondary, page.secondaryShift)}
      <div className={styles.controls} role="group" aria-label={`${label} pages`}>
        <span>{section && `${section} · `}Page {current + 1} of {pages.length}</span>
        <Button variant="ghost" aria-label={`Previous ${label} page`} onClick={() => setIndex((current + pages.length - 1) % pages.length)}>Previous</Button>
        <Button variant="secondary" aria-label={`${paused ? 'Resume' : 'Pause'} ${label} pages`} onClick={() => setPaused(!paused)}>{paused ? 'Resume' : 'Pause'}</Button>
        <Button variant="ghost" aria-label={`Next ${label} page`} onClick={() => setIndex((current + 1) % pages.length)}>Next</Button>
      </div>
    </div>
  )
}
