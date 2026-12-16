import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { App } from '../src/ui/App.tsx'
import { PlannerProvider } from '../src/ui/context.tsx'
import { initialState } from '../src/store/defaults.ts'
import { PlannerStore } from '../src/store/store.ts'

function open(page: string) {
  window.location.hash = `#/${page}`
  const store = new PlannerStore(localStorage, () => initialState({}))
  render(<PlannerProvider store={store}><App /></PlannerProvider>)
  return store
}
const goTo = (page: string) => act(() => {
  window.location.hash = `#/${page}`
  window.dispatchEvent(new HashChangeEvent('hashchange'))
})
beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('main workflow', () => {
  it('searches, adds a course, picks a group, detects a conflict, undoes, and survives reload', async () => {
    const user = userEvent.setup()
    const store = open('catalogue')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^474 courses/)
    await user.type(screen.getByRole('searchbox', { name: /Search code/ }), '16637')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^1 course /)
    await user.click(screen.getByRole('button', { name: 'Add 16637' }))

    goTo('builder')
    expect(screen.getByText(/Not verified/)).toBeTruthy()
    await user.selectOptions(screen.getByLabelText('Group for 16637'), '16637:55:Getafe')
    expect(screen.getByText('Conflict-free')).toBeTruthy()

    await user.type(screen.getByRole('combobox', { name: /Add a course/ }), '16641{Enter}')
    await user.selectOptions(screen.getByLabelText('Group for 16641'), '16641:56:Getafe')
    expect(screen.getByText('Conflict-free')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '1' } })
    await user.click(screen.getByRole('button', { name: 'Block' }))
    expect(screen.getByText('2 conflicts')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByText('Conflict-free')).toBeTruthy()

    const saved = store.getSnapshot().state
    cleanup()
    expect(open('builder').getSnapshot().state).toEqual(saved)
    expect(screen.getByText('Conflict-free')).toBeTruthy()
  })

  it('imports a pasted official page only after review', async () => {
    const user = userEvent.setup()
    const store = open('data')
    act(() => store.update('clear', (s) => ({ ...s, groups: [] })))
    const html = readFileSync('tests/fixtures/official-demografia.html', 'utf8')
    fireEvent.paste(screen.getByLabelText(/Paste a UC3M/), { clipboardData: { getData: (t: string) => (t === 'text/html' ? html : '') } })
    const review = screen.getByLabelText('Import review')
    expect(within(review).getAllByRole('checkbox')).toHaveLength(2)
    expect(store.getSnapshot().state.groups).toHaveLength(0)
    await user.click(within(review).getByRole('button', { name: /Import 2 selected/ }))
    expect(store.getSnapshot().state.groups.map((g) => g.id)).toEqual(['16637:55:Getafe', '16637:56:Getafe'])
  })

  it('tracks the two approval stages separately', async () => {
    const user = userEvent.setup()
    const store = open('transfer')
    await user.type(screen.getByRole('combobox', { name: 'Track a course' }), '19770{Enter}')
    const stage = screen.getByRole('group', { name: /Psychology Department/ })
    await user.selectOptions(within(stage).getByLabelText('Status'), 'approved')
    const s = store.getSnapshot().state
    expect(s.majorApprovals[0]).toMatchObject({ courseCode: '19770', status: 'approved' })
    expect(s.transferEvaluations[0]).toMatchObject({ courseCode: '19770', status: 'not-started', umCredits: null })
  })
})
