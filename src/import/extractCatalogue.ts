import type { Campus, CatalogueFile, Listing, ListingLanguage } from '../domain/types.ts'

export const EXPECTED_LISTINGS = 571
export const EXPECTED_COURSES = 474

export interface ExtractedListing {
  listing: Listing
  /** Base64 WebP crop of the original UC3M row. */
  imageBase64: string
}

/** Find the JSON array assigned to `const rows=` without evaluating any script. */
export function readRowsLiteral(html: string): unknown[] {
  const marker = html.indexOf('const rows=')
  if (marker < 0) throw new Error('Could not find "const rows=" in the source HTML.')
  const start = html.indexOf('[', marker)
  let depth = 0
  let inString = false
  for (let i = start; i < html.length; i++) {
    const ch = html[i]
    if (inString) {
      if (ch === '\\') i++
      else if (ch === '"') inString = false
    } else if (ch === '"') inString = true
    else if (ch === '[') depth++
    else if (ch === ']' && --depth === 0) return JSON.parse(html.slice(start, i + 1)) as unknown[]
  }
  throw new Error('The rows array in the source HTML is not terminated.')
}

const fail = (index: number, why: string): never => {
  throw new Error(`Source row ${index + 1}: ${why}`)
}

export function extractListings(html: string): ExtractedListing[] {
  return readRowsLiteral(html).map((row, i) => {
    if (!Array.isArray(row) || row.length !== 10) return fail(i, 'expected 10 columns')
    const [code, title, year, studies, type, ects, language, campus, file, image] = row as unknown[]
    if (!Number.isInteger(code)) return fail(i, `invalid course code ${String(code)}`)
    if (typeof title !== 'string') return fail(i, 'invalid title')
    if (year !== '' && !Number.isInteger(year)) return fail(i, 'invalid year')
    const degree = typeof studies === 'string' ? /^(\d+)-(.+)$/.exec(studies) : null
    if (!degree) return fail(i, `invalid degree "${String(studies)}"`)
    if (typeof type !== 'string' || !type) return fail(i, 'invalid type')
    if (typeof ects !== 'number' || !(ects > 0)) return fail(i, 'invalid ECTS')
    if (language !== 'English' && language !== 'Bilingual') return fail(i, 'invalid language')
    if (campus !== 'Getafe' && campus !== 'Leganés') return fail(i, 'invalid campus')
    if (typeof file !== 'string' || typeof image !== 'string' || !image) return fail(i, 'missing evidence')
    const id = `L${String(i + 1).padStart(3, '0')}`
    return {
      imageBase64: image,
      listing: {
        id,
        courseCode: String(code),
        title: title.trim() || null,
        year: year === '' ? null : (year as number),
        degreeCode: degree[1]!,
        degreeName: degree[2]!.trim(),
        type,
        ects,
        language: language as ListingLanguage,
        campus: campus as Campus,
        sourceImage: file,
        evidence: `${id}.webp`,
      },
    }
  })
}

export function buildCatalogueFile(listings: Listing[], sourceFile: string, sourceSha256: string): CatalogueFile {
  const courseCount = new Set(listings.map((l) => l.courseCode)).size
  return { meta: { sourceFile, sourceSha256, listingCount: listings.length, courseCount }, listings }
}
