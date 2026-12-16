import { beforeEach, describe, expect, it } from 'vitest'
import * as ops from '../src/domain/scheduleOps.ts'
import { DEFAULT_PREFERENCES, initialState } from '../src/store/defaults.ts'
import { deserialize, serialize, STORAGE_KEY } from '../src/store/persistence.ts'
import { PlannerStore } from '../src/store/store.ts'
import { group, lsa } from './helpers.ts'

const fresh = () => initialState({})
beforeEach(() => localStorage.clear())
const rename = (name: string) => (s: ReturnType<typeof fresh>) => ops.addSchedule(s, ops.makeSchedule(name))

describe('group selection and locks', () => {
  const g1 = group('1', 'a', [[1, '09:00', '10:00']])
  const g2 = group('1', 'b', [[2, '09:00', '10:00']])
  const base = ops.addCourse(ops.makeSchedule('s'), '1')
  it('adds a course once, without guessing a group, and refuses unavailable courses', () => {
    expect(base.items).toEqual([{ courseCode: '1', groupId: null, courseLocked: false, groupLocked: false }])
    expect(ops.addCourse(base, '1')).toBe(base)
    expect(ops.addCourse(base, '20971')).toBe(base)
  })
  it('changes groups until locked', () => {
    const chosen = ops.selectGroup(base, '1', g1)
    expect(ops.selectGroup(chosen, '1', g2).items[0]!.groupId).toBe(g2.id)
    const locked = ops.toggleGroupLock(chosen, '1')
    expect(ops.selectGroup(locked, '1', g2)).toBe(locked)
    expect(ops.removeCourse(locked, '1')).toBe(locked)
    expect(ops.toggleGroupLock(base, '1')).toBe(base)
    expect(ops.selectGroup(base, '1', group('2', 'a', []))).toBe(base)
  })
  it('clears selections when a group is deleted', () => {
    let s = { ...fresh(), groups: [g1], schedules: [ops.toggleGroupLock(ops.selectGroup(base, '1', g1), '1')] }
    s = { ...s, preferences: { ...s.preferences, lockedGroups: { '1': g1.id, '2': 'other' } } }
    const next = ops.deleteGroup(s, g1.id)
    expect(next.schedules[0]!.items[0]).toMatchObject({ groupId: null, groupLocked: false })
    expect(next.preferences.lockedGroups).toEqual({ '2': 'other' })
  })
  it('duplicates independently and deletes safely', () => {
    let s = ops.addSchedule(fresh(), { ...base, name: 'Plan' })
    s = ops.duplicateSchedule(ops.duplicateSchedule(s, base.id), base.id)
    expect(s.schedules.map((x) => x.name)).toEqual(['Plan', 'Plan copy', 'Plan copy 2'])
    s = ops.editSchedule(s, s.schedules[1]!.id, (x) => ops.removeCourse(x, '1'))
    expect(s.schedules[0]!.items).toHaveLength(1)
    s = ops.deleteSchedule(s, s.activeScheduleId!)
    expect(s.schedules.some((x) => x.id === s.activeScheduleId)).toBe(true)
  })
})

describe('persistence', () => {
  it('saves automatically and restores on reload', () => {
    const store = new PlannerStore(localStorage, fresh)
    store.update('Add', rename('Kept'))
    expect(new PlannerStore(localStorage, fresh).getSnapshot().state).toEqual(store.getSnapshot().state)
  })
  it('undoes, redoes, and merges typing into one step', () => {
    const store = new PlannerStore(localStorage, fresh)
    const start = store.getSnapshot().state
    store.update('Add', rename('A'))
    const added = store.getSnapshot().state
    const id = added.activeScheduleId!
    for (const n of ['B', 'Bc', 'Bcd']) store.update('Rename', (s) => ops.editSchedule(s, id, (x) => ({ ...x, name: n })), 'name')
    expect(store.getSnapshot().undoLabel).toBe('Rename')
    store.undo()
    expect(store.getSnapshot().state).toBe(added)
    store.undo()
    expect(store.getSnapshot().state).toBe(start)
    store.redo()
    store.redo()
    expect(store.getSnapshot().state.schedules[0]!.name).toBe('Bcd')
    store.undo()
    store.update('Other', rename('C'))
    expect(store.getSnapshot().redoLabel).toBeNull()
  })
  it('keeps a copy of unreadable data instead of overwriting it', () => {
    localStorage.setItem(STORAGE_KEY, '{broken')
    const store = new PlannerStore(localStorage, fresh)
    expect(store.getSnapshot().problem).toMatch(/could not be read/)
    expect(Object.keys(localStorage).filter((k) => k.includes('unreadable')).map((k) => localStorage.getItem(k))).toEqual(['{broken'])
  })
  it('reports a failed save', () => {
    const full = { getItem: () => null, setItem: () => { throw new Error('quota') } } as unknown as Storage
    const store = new PlannerStore(full, fresh)
    store.update('Add', rename('A'))
    expect(store.getSnapshot().problem).toMatch(/could not be saved/)
  })
  it('adopts changes from another tab', () => {
    const store = new PlannerStore(localStorage, fresh)
    const other = rename('Other tab')(fresh())
    store.handleStorageEvent({ key: STORAGE_KEY, newValue: serialize(other) })
    expect(store.getSnapshot().state).toEqual(other)
  })
})

describe('backup', () => {
  it('round-trips everything', () => {
    const state = { ...rename('X')(fresh()), transferEvaluations: [lsa('1', { umCredits: 3 })], courseNotes: { '1': { favorite: true, difficulty: 2, difficultySource: 'a', notes: 'b' } } }
    const r = deserialize(serialize(state))
    expect(r.ok && r.data).toEqual(state)
  })
  it('rejects foreign, newer, and damaged files with reasons', () => {
    expect(deserialize('{}')).toMatchObject({ ok: false })
    expect(deserialize(serialize(fresh()).replace('"schemaVersion":1', '"schemaVersion":99'))).toMatchObject({ ok: false, errors: [expect.stringMatching(/99/)] })
    const bad = { ...fresh(), preferences: { ...DEFAULT_PREFERENCES, latestEnd: { mode: 'hard' as const, value: '25:00' } } }
    expect(deserialize(serialize(bad))).toMatchObject({ ok: false, errors: [expect.stringMatching(/latestEnd/)] })
  })
})
