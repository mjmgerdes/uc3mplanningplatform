import { useMemo } from 'react'
import { courseMap } from '../data/catalogue.ts'
import { checkSchedule, selectedGroups, type GroupIndex } from '../domain/conflicts.ts'
import { totalEcts } from '../domain/courses.ts'
import { travelBuffer } from '../domain/generator.ts'
import { timetableMetrics } from '../domain/metrics.ts'
import { requirementCoverage, verifiedUmCredits } from '../domain/requirements.ts'
import type { PlannerState, Schedule } from '../domain/types.ts'

export function summarize(schedule: Schedule, state: PlannerState, groups: GroupIndex) {
  const codes = schedule.items.map((i) => i.courseCode)
  const selected = selectedGroups(schedule, groups)
  const rated = codes.flatMap((c) => state.courseNotes[c]?.difficulty ?? [])
  return {
    codes,
    selected,
    colors: new Map(codes.map((c, i) => [c, i])),
    check: checkSchedule(schedule, groups, travelBuffer(state.preferences), courseMap),
    ects: totalEcts(codes, courseMap),
    um: verifiedUmCredits(codes, state.transferEvaluations),
    metrics: timetableMetrics(selected, state.preferences.earlyThreshold),
    coverage: requirementCoverage(state.requirements.filter((r) => !r.done), codes, state),
    difficulty: rated.length ? { average: rated.reduce((a, b) => a + b, 0) / rated.length, rated: rated.length } : null,
  }
}
export type ScheduleSummary = ReturnType<typeof summarize>

export function useScheduleSummary(schedule: Schedule | null, state: PlannerState, groups: GroupIndex) {
  return useMemo(() => (schedule ? summarize(schedule, state, groups) : null), [schedule, state, groups])
}
