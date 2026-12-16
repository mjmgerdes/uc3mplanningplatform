/** RFC 4180 CSV parser. Returns records keyed by lower-case header. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const input = text.replace(/^﻿/, '')
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (quoted) throw new Error('The CSV has an unclosed quote.')
  if (field || row.length) rows.push([...row, field])
  const filled = rows.filter((r) => r.some((f) => f.trim()))
  const header = (filled.shift() ?? []).map((h) => h.trim().toLowerCase())
  return filled.map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])))
}

export const toCsv = (rows: (string | number | null)[][]) =>
  rows
    .map((r) =>
      r.map((v) => (v === null ? '' : /[",\r\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v))).join(','),
    )
    .join('\r\n') + '\r\n'
