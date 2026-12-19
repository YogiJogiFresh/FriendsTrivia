import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { displayPages, pageCount } from '../../lib/displayPages'
import { DisplayLobbyRoster } from './DisplayLobbyRoster'

it('keeps all seats and connection details available for column layout', () => {
  const players = Array.from({ length: 50 }, (_, i) => ({
    id: `p${i}`, nickname: `Player ${i}`, teamName: 'Blue', score: 0, connected: i !== 49,
  }))
  const html = renderToStaticMarkup(<DisplayLobbyRoster players={players} connected />)
  expect(html).toContain('Players (50)')
  expect(html.match(/<li\b/g)).toHaveLength(50)
  expect(html).toContain('Player 49')
  expect(html).toContain('Reconnecting')
})

it('counts partially filled pages but not rounding at a column boundary', () => {
  expect(pageCount({ clientWidth: 800, scrollWidth: 800 })).toBe(1)
  expect(pageCount({ clientWidth: 800, scrollWidth: 1601 })).toBe(2)
  expect(pageCount({ clientWidth: 800, scrollWidth: 2000 })).toBe(3)
})

it('shows paired results together or alternates unequal lists after all winner pages', () => {
  expect(displayPages(0, 1, 1, true, 600, 200)).toEqual([
    { primary: 0, secondary: 0, primaryShift: 400, secondaryShift: -200 },
  ])
  expect(displayPages(2, 2, 3, false, 400)).toEqual([
    { summary: 0 }, { summary: 1 }, { primary: 0, primaryShift: 0 }, { secondary: 0 },
    { primary: 1, primaryShift: 200 }, { secondary: 1 }, { secondary: 2 },
  ])
})
