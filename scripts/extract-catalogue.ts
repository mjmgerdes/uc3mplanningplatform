/**
 * Reads the original catalogue HTML (never modified) and writes
 *   src/data/catalogue.json   course listings
 *   public/evidence/*.webp    original screenshot crops (git-ignored)
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCatalogueFile, EXPECTED_COURSES, EXPECTED_LISTINGS, extractListings } from '../src/import/extractCatalogue.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(process.argv[2] ?? join(root, 'UC3M.html'))
const html = readFileSync(source)
const extracted = extractListings(html.toString('utf8'))
const file = buildCatalogueFile(
  extracted.map((e) => e.listing),
  basename(source),
  createHash('sha256').update(html).digest('hex'),
)
const { listingCount, courseCount } = file.meta
if (listingCount !== EXPECTED_LISTINGS || courseCount !== EXPECTED_COURSES) {
  throw new Error(`Expected ${EXPECTED_LISTINGS}/${EXPECTED_COURSES} listings/courses, found ${listingCount}/${courseCount}.`)
}
const evidenceDir = join(root, 'public', 'evidence')
mkdirSync(evidenceDir, { recursive: true })
for (const { listing, imageBase64 } of extracted) {
  const bytes = Buffer.from(imageBase64, 'base64')
  if (bytes.toString('latin1', 8, 12) !== 'WEBP') throw new Error(`${listing.id}: evidence is not a WebP image`)
  writeFileSync(join(evidenceDir, listing.evidence), bytes)
}
writeFileSync(
  join(root, 'src', 'data', 'catalogue.json'),
  `{\n"meta":${JSON.stringify(file.meta)},\n"listings":[\n${file.listings.map((l) => JSON.stringify(l)).join(',\n')}\n]}\n`,
)
console.log(`Extracted ${listingCount} listings, ${courseCount} courses, ${extracted.length} evidence images.`)
