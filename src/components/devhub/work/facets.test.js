// אפשרויות המסננים: מונים, "ללא", ערכים שנבחרו בלי פריטים, "אני", והבדלי סוג רשימה.
import { describe, expect, test } from 'vitest'
import { ME, NONE_VALUE, defaultFilters } from '@/lib/workhub/filters'
import { makeItem } from '@/lib/workhub/testing'
import { FACET_SPECS, buildFacets, isSelected, toggleValue } from './facets'

const items = [
  makeItem({ number: 1, priority: 'P0', assignees: ['dana'], labels: ['bug'], area: 'חיפוש', milestoneTitle: 'v1.10', maintainers: [{ login: 'ypl', inferred: true }] }),
  makeItem({ number: 2, priority: 'P0', assignees: ['dana', 'avi'], labels: ['bug', 'ui'], milestoneTitle: 'v1.10' }),
  makeItem({ number: 3, priority: null, labels: [], waitingOn: 'triage' }),
]

describe('buildFacets', () => {
  const facets = buildFacets(items, { kind: 'issues', filters: defaultFilters(), viewerLogin: null })

  test('עדיפות: תווית בעברית, מונה, ו"ללא" לפריטים בלי ערך', () => {
    expect(facets.priorities.find((o) => o.value === 'P0')).toMatchObject({ label: 'דחוף', count: 2 })
    expect(facets.priorities.find((o) => o.value === NONE_VALUE)).toMatchObject({ label: 'ללא', count: 1 })
  })

  test('גרסאות: תווית ברורה ו"בלי גרסת יעד"', () => {
    const labels = facets.versions.map((o) => o.label)
    expect(labels.some((l) => l.startsWith('1.10.0'))).toBe(true)
    expect(labels).toContain('בלי גרסת יעד')
  })

  test('אחראים ומתחזקים משוערים נספרים', () => {
    expect(facets.assignees.find((o) => o.value.toLowerCase() === 'dana').count).toBe(2)
    expect(facets.maintainers.find((o) => o.value === 'ypl').count).toBe(1)
  })

  test('enum קבוע (ממתין ל, מקור, מצב PR): כל הערכים מוצגים, גם עם 0', () => {
    expect(facets.waiting.find((o) => o.value === 'triage')).toMatchObject({ label: 'ממתין לסיווג', count: 1 })
    expect(facets.waiting.find((o) => o.value === 'release').count).toBe(0)
    expect(facets.sources.map((o) => o.label)).toContain('סוכן AI')
  })

  test('ערך שנבחר ואין לו פריטים — נשאר גלוי כדי שאפשר לבטל', () => {
    const f = buildFacets(items, { kind: 'issues', filters: { ...defaultFilters(), labels: ['ghost'] }, viewerLogin: null })
    expect(f.labels.find((o) => o.value === 'ghost')).toMatchObject({ count: 0 })
  })

  test('"אני" ראשון כשהצופה מחובר, בלי כפילות של ה-login', () => {
    const f = buildFacets(items, { kind: 'issues', filters: defaultFilters(), viewerLogin: 'dana' })
    expect(f.assignees[0]).toEqual({ value: ME, label: 'אני', count: 2 })
    expect(f.assignees.filter((o) => o.value.toLowerCase() === 'dana')).toHaveLength(0)
  })

  test('ברשימת PR אין מסנני סוג / עדיפות / שלב', () => {
    const f = buildFacets([], { kind: 'prs', filters: defaultFilters() })
    expect(f.priorities).toBeUndefined()
    expect(f.types).toBeUndefined()
    expect(f.waiting).toBeDefined()
    for (const [field, spec] of Object.entries(FACET_SPECS)) expect(Boolean(f[field])).toBe(spec.kinds.includes('prs'))
  })
})

describe('isSelected / toggleValue', () => {
  test('לא תלוי רישיות', () => {
    expect(isSelected(['Dana'], 'dana')).toBe(true)
    expect(toggleValue(['Dana'], 'dana')).toEqual([])
    expect(toggleValue([], 'x')).toEqual(['x'])
  })
})
