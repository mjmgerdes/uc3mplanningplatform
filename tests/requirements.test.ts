import { describe, expect, it } from 'vitest'
import { requirementCoverage, verifiedUmCredits } from '../src/domain/requirements.ts'
import { lsa, major, requirement } from './helpers.ts'

const cover = (r: ReturnType<typeof requirement>, codes: string[], t = [lsa('0')], m = [major('0')]) =>
  requirementCoverage([r], codes, { transferEvaluations: t, majorApprovals: m })[0]!

describe('two-stage approvals', () => {
  const r = requirement('gateway')
  const linked = major('1', { requirementIds: ['gateway'] })
  it('needs both LSA and department approval', () => {
    expect(cover(r, ['1'], [], [linked])).toMatchObject({ level: 'partial', satisfied: false })
    expect(cover(r, ['1'], [lsa('1')], [linked])).toMatchObject({ level: 'confirmed', satisfied: true })
    expect(cover(r, ['1'], [lsa('1', { status: 'submitted' })], [{ ...linked, status: 'submitted' }]).level).toBe('potential')
    expect(cover(r, ['1'], [lsa('1', { status: 'denied' })], [linked]).level).toBe('denied')
  })
  it('counts only linked courses that are in the schedule', () => {
    expect(cover(r, ['2'], [lsa('1')], [linked]).level).toBe('none')
    expect(cover(r, ['1'], [lsa('1')], [major('1')]).level).toBe('none')
  })
})

describe('credits', () => {
  const social = requirement('ss', { unit: 'credits', needed: 3, stages: ['lsa'], distributions: ['SS'] })
  it('never converts ECTS: unknown UM credits add nothing', () => {
    expect(cover(social, ['1'], [lsa('1', { distribution: 'SS' })])).toMatchObject({ level: 'confirmed', confirmed: 0, satisfied: false })
    expect(cover(social, ['1'], [lsa('1', { distribution: 'SS', umCredits: 3 })])).toMatchObject({ confirmed: 3, satisfied: true })
    expect(cover(social, ['1', '1'], [lsa('1', { distribution: 'SS', umCredits: 2 })]).confirmed).toBe(2)
  })
  it('keeps an unconfirmed amount unsatisfied', () => {
    expect(cover({ ...social, needed: null }, ['1'], [lsa('1', { distribution: 'SS', umCredits: 9 })]).satisfied).toBe(false)
  })
  it('counts residency only when the department granted it', () => {
    const res = requirement('res', { unit: 'credits', needed: 4, stages: ['major'], creditSource: 'residency-credits' })
    const link = { requirementIds: ['res'] }
    expect(cover(res, ['1'], [lsa('1', { umCredits: 4 })], [major('1', link)]).confirmed).toBe(0)
    expect(cover(res, ['1'], [], [major('1', { ...link, residencyCredits: 4 })]).satisfied).toBe(true)
  })
  it('sums only approved, recorded UM credits', () => {
    expect(verifiedUmCredits(['1', '2', '3', '4'], [lsa('1', { umCredits: 3 }), lsa('2'), lsa('3', { status: 'submitted', umCredits: 4 })]))
      .toEqual({ credits: 3, unverified: ['2', '3', '4'] })
  })
})
