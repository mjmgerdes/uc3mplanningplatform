import raw from './catalogue.json'
import { buildCourses } from '../domain/courses.ts'
import type { CatalogueFile } from '../domain/types.ts'

export const catalogue = raw as CatalogueFile
export const courses = buildCourses(catalogue.listings)
export const courseMap = new Map(courses.map((c) => [c.code, c]))
export const degrees = [...new Map(catalogue.listings.map((l) => [l.degreeCode, l.degreeName]))].sort((a, b) =>
  a[1].localeCompare(b[1]),
)
