import { isTime, weekdayOf } from '../domain/time.ts'
import type { Campus, CourseGroup, DateRange, Meeting, MeetingKind, Weekday } from '../domain/types.ts'

/**
 * Parser for UC3M's public timetable pages (aplicaciones.uc3m.es/horarios-web/publicacion/…),
 * from HTML the user copied or saved. It never fetches anything.
 */

const MONTHS: Record<string, string> = {
  ene: '01', feb: '02', mar: '03', abr: '04', may: '05', jun: '06', jul: '07', ago: '08',
  sep: '09', oct: '10', nov: '11', dic: '12',
}
const DAYS: Record<string, Weekday> = { lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6, domingo: 7 }
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

export interface OfficialPageResult {
  groups: CourseGroup[]
  errors: string[]
  warnings: string[]
}

/** Text of a cell with line breaks at block boundaries. */
function cellLines(el: Element): string[] {
  let out = ''
  const walk = (node: Node) => {
    if (node.nodeType === 3) out += (node.textContent ?? '').replace(/\s+/g, ' ')
    else if (node.nodeType === 1) {
      const tag = (node as Element).tagName
      if (tag === 'BR') out += '\n'
      const block = tag === 'DIV' || tag === 'P' || tag === 'TD'
      if (block) out += '\n'
      node.childNodes.forEach(walk)
      if (block) out += '\n'
    }
  }
  walk(el)
  return out.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

/** Resolve each cell to a column, honouring rowspan and colspan. */
function gridCells(table: Element): { cell: Element; column: number }[] {
  const cells: { cell: Element; column: number }[] = []
  const busy: number[] = []
  for (const row of table.querySelectorAll('tr')) {
    let column = 0
    const next: [number, number][] = []
    for (const cell of [...row.children]) {
      while ((busy[column] ?? 0) > 0) column++
      const colspan = Number(cell.getAttribute('colspan')) || 1
      const rowspan = Number(cell.getAttribute('rowspan')) || 1
      cells.push({ cell, column })
      for (let k = 0; k < colspan; k++) next.push([column + k, rowspan])
      column += colspan
    }
    for (let k = 0; k < busy.length; k++) if (busy[k]) busy[k]!--
    for (const [c, span] of next) busy[c] = Math.max(busy[c] ?? 0, span - 1)
  }
  return cells
}

function kindOf(label: string): MeetingKind {
  const l = plain(label)
  if (l.includes('magistral')) return 'lecture'
  if (l.includes('laborator')) return 'lab'
  if (l.includes('practica')) return 'practice'
  return 'other'
}

const pad = (t: string) => t.padStart(5, '0')

function parseDates(line: string, year: number): DateRange[] | null {
  const m = /^(\d{1,2})\.([a-z]{3})(?:\s*-\s*(\d{1,2})\.([a-z]{3}))?\s*:?\s*(.*)$/i.exec(line)
  if (!m) return null
  const date = (d: string, mon: string) => {
    const mm = MONTHS[mon.toLowerCase()]
    return mm ? `${year}-${mm}-${d.padStart(2, '0')}` : null
  }
  const start = date(m[1]!, m[2]!)
  const end = m[3] ? date(m[3], m[4]!) : start
  return start && end && end >= start ? [{ start, end, room: m[5]?.trim() || null }] : null
}

interface Session {
  code: string
  /** Specific groups, or the groups listed for a shared lecture. Empty = applies to all groups on the page. */
  labels: string[]
  meeting: Omit<Meeting, 'id'>
}

export function parseOfficialPage(
  html: string,
  options: { url?: string | null; importedAt: string; /** When the page was copied or saved. */ verifiedAt?: string },
): OfficialPageResult {
  const result: OfficialPageResult = { groups: [], errors: [], warnings: [] }
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const pageText = (doc.body.textContent ?? '').replace(/\s+/g, ' ')

  const yearMatch = /Curso (\d{4})\/(\d{4})/i.exec(pageText)
  const term = /(\d)\s*[oº]?\.?\s*cuatrimestre/i.exec(pageText)
  const campus = (/\((Getafe|Leganés|Colmenarejo)\)/.exec(pageText)?.[1] as Campus | undefined) ?? null
  if (!yearMatch) result.errors.push('The academic year is not on this page. Copy the whole page, including the heading.')
  else if (yearMatch[1] !== '2026') result.errors.push(`This page is for ${yearMatch[1]}/${yearMatch[2]}, not 2026/2027.`)
  if (!term) result.errors.push('The semester is not on this page. Copy the whole page, including the heading.')
  else if (term[1] !== '2') result.errors.push('This page is for the first semester. Choose "2º cuatrimestre" on the UC3M site.')
  if (result.errors.length) return result
  if (!campus) result.warnings.push('The campus is not shown in the page heading, so it is left unknown.')
  const year = Number(yearMatch![2])

  const sessions: Session[] = []
  const tables = [...doc.querySelectorAll('table')].filter((t) => /LUNES/i.test(t.textContent ?? ''))
  if (!tables.length) result.errors.push('No weekly timetable was found on this page.')
  for (const table of tables) {
    const cells = gridCells(table)
    const days = new Map<number, Weekday>()
    for (const { cell, column } of cells) {
      const day = DAYS[plain(cell.textContent ?? '')]
      const span = Number(cell.getAttribute('colspan')) || 1
      if (day) for (let k = 0; k < span; k++) days.set(column + k, day)
    }
    for (const { cell, column } of cells) {
      const lines = cellLines(cell)
      const text = lines.join('\n')
      const codes = [...text.matchAll(/(?:^|\n)(\d{3,5})-/g)]
      if (!codes.length) continue
      const where = `Session "${lines.slice(0, 3).join(' / ')}"`
      const weekday = days.get(column)
      if (!weekday) {
        result.errors.push(`${where}: could not determine the weekday.`)
        continue
      }
      if (codes.length > 1) {
        result.errors.push(`${where}: the cell holds several sessions and was not imported. Enter it by hand.`)
        continue
      }
      const time = /(\d{1,2}:\d{2})\s*a\s*(\d{1,2}:\d{2})/.exec(text)
      const start = time && pad(time[1]!)
      const end = time && pad(time[2]!)
      if (!start || !end || !isTime(start) || !isTime(end) || end <= start) {
        result.errors.push(`${where}: no valid class time.`)
        continue
      }
      const timeLine = lines.findIndex((l) => l.includes(time[0]))
      const dateRanges: DateRange[] = []
      for (const line of lines.slice(timeLine + 1)) {
        const parsed = parseDates(line, year)
        if (parsed) dateRanges.push(...parsed)
        else result.warnings.push(`${where}: could not read "${line}".`)
      }
      for (const r of dateRanges) {
        if (weekdayOf(r.start) !== weekday) {
          result.warnings.push(`${where}: first date ${r.start} is not on the weekday shown; check it.`)
        }
      }
      const code = codes[0]![1]!
      const listed = /\(grupos?\s+([^)]+)\)/i.exec(text)
      const own = [...text.matchAll(/grp\.\s*([0-9A-Za-z]+)/g)].map((m) => m[1]!)
      const labels = listed ? listed[1]!.split(/\s*(?:,|\by\b)\s*/).map((s) => s.trim()).filter(Boolean) : [...new Set(own)]
      sessions.push({
        code,
        labels,
        meeting: {
          kind: kindOf(lines[0]!),
          sourceLabel: lines[0]! + (listed ? ` ${listed[0]}` : ''),
          weekday,
          start,
          end,
          dateRanges,
          campus: null,
        },
      })
    }
  }

  for (const code of new Set(sessions.map((s) => s.code))) {
    const own = sessions.filter((s) => s.code === code)
    const labels = [...new Set(own.flatMap((s) => s.labels))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    if (!labels.length) {
      result.errors.push(`${code}: no group number is shown, so it was not imported.`)
      continue
    }
    const anyPractice = own.some((s) => s.meeting.kind !== 'lecture')
    for (const label of labels) {
      const mine = own.filter((s) => !s.labels.length || s.labels.includes(label))
      const issues: string[] = []
      if (own.some((s) => !s.labels.length)) issues.push('A session without a group number was assumed to apply to every group.')
      const hasPractice = mine.some((s) => s.meeting.kind !== 'lecture')
      const hasLecture = mine.some((s) => s.meeting.kind === 'lecture')
      let complete = true
      if (!hasPractice) {
        complete = false
        issues.push(
          anyPractice
            ? 'Other groups have a practical session but none is shown for this group.'
            : 'Only the lecture is shown. A practical session may be missing.',
        )
      }
      if (!hasLecture) issues.push('No lecture is shown on this page. Check whether the group has one.')
      if (mine.some((s) => !s.meeting.dateRanges.length)) issues.push('Teaching dates are missing for at least one session.')
      const id = `${code}:${label}:${campus ?? 'unknown'}`
      result.groups.push({
        id,
        courseCode: code,
        label,
        campus,
        language: null,
        professor: null,
        meetings: mine.map((s, i) => ({ ...s.meeting, id: `${id}:m${i + 1}` })),
        complete,
        issues,
        provenance: {
          source: 'uc3m-public-timetable',
          url: options.url ?? null,
          verifiedAt: options.verifiedAt ?? options.importedAt,
          importedAt: options.importedAt,
          note: null,
        },
      })
    }
  }
  if (tables.length && !sessions.length && !result.errors.length) result.errors.push('The timetable on this page is empty.')
  return result
}

const CENTRE: Partial<Record<Campus, number>> = { Getafe: 1, Leganés: 2 }

/** Public timetable page for one course in one degree plan. */
export function officialPageUrl(courseCode: string, degreeCode: string, campus: Campus): string {
  return `https://aplicaciones.uc3m.es/horarios-web/publicacion/2026/porCentroPlanAsignatura.tt?plan=${degreeCode}&centro=${CENTRE[campus] ?? 1}&asignatura=${courseCode}&tipoPer=C&valorPer=2`
}
export const OFFICIAL_INDEX_URL = 'https://aplicaciones.uc3m.es/horarios-web/publicacion/principal.page'
