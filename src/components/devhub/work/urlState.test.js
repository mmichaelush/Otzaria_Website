// מצב הלוח בכתובת: round trip, ברירות מחדל של לשוניות, x=1, "הסינון האחרון", וקישור שיתוף בלי מאגרים פרטיים.
import { describe, expect, test } from 'vitest'
import { defaultFilters, normalizeFilters, serializeFilters } from '@/lib/workhub/filters'
import { filtersForTab } from '@/lib/workhub/presets'
import { buildHubQuery, hubUrl, parseHubUrl, sameHubState, stateForTab, toSearchString } from './urlState'

const state = (tab, patch = {}) => ({ tab, filters: normalizeFilters({ ...filtersForTab(tab), ...patch }) })

describe('parseHubUrl / buildHubQuery', () => {
  test('כתובת ריקה: לשונית ברירת מחדל ומסננים ברירת מחדל', () => {
    const s = parseHubUrl('')
    expect(s.tab).toBe('issues')
    expect(serializeFilters(s.filters)).toBe('')
    expect(buildHubQuery(s)).toBe('')
  })

  test('round trip של מסננים מלאים + לשונית', () => {
    const original = state('prs', { repos: ['otzaria', 'otzaria-library'], q: 'חיפוש', state: 'all', labels: ['bug'], group: 'repo', sort: [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }] })
    const q = buildHubQuery(original)
    const back = parseHubUrl(q)
    expect(back.tab).toBe('prs')
    expect(serializeFilters(back.filters)).toBe(serializeFilters(original.filters))
    expect(sameHubState(back, original)).toBe(true)
  })

  test('לשונית עם מסנן מוגדר מראש: ?tab בלבד נותן את ברירות המחדל שלה', () => {
    const s = parseHubUrl('tab=blocked')
    expect(s.tab).toBe('blocked')
    expect(s.filters.blocked).toBe(true)
  })

  test('המשתמש הסיר את מסנן הלשונית: x=1 שומר על זה ברענון', () => {
    const cleared = state('blocked', { blocked: false })
    const q = buildHubQuery(cleared)
    expect(q).toContain('x=1')
    expect(parseHubUrl(q).filters.blocked).toBe(false)
  })

  test('לשונית לא מוכרת — ברירת המחדל; פרמטרים לא מוכרים מתעלמים', () => {
    expect(parseHubUrl('tab=nope&zzz=1').tab).toBe('issues')
  })

  test('כתובת בלי פרמטרים נפתחת מהסינון האחרון; עם פרמטרים — לא', () => {
    const lastFilter = { kind: 'prs', query: 'r=otzaria&st=all' }
    const restored = parseHubUrl('', { lastFilter })
    expect(restored).toMatchObject({ tab: 'prs', restored: true })
    expect(restored.filters.repos).toEqual(['otzaria'])
    expect(parseHubUrl('q=abc', { lastFilter }).restored).toBe(false)
    expect(parseHubUrl('tab=issues', { lastFilter }).restored).toBe(false)
  })

  test('toSearchString: אובייקט searchParams של Next, מערך וערך יחיד', () => {
    expect(toSearchString({ q: 'a', r: ['x', 'y'], none: undefined })).toBe('q=a&r=x&r=y')
    expect(toSearchString('?a=1')).toBe('a=1')
    expect(toSearchString(new URLSearchParams('a=2'))).toBe('a=2')
  })
})

describe('קישור שיתוף', () => {
  test('בלי מאגרים פרטיים, ו-login הצופה הופך ל-@me', () => {
    const s = state('issues', { repos: ['otzaria', 'secret-repo'], assignees: ['Dana'], q: 'x' })
    const q = buildHubQuery(s, { omitRepos: ['Secret-Repo'], viewerLogin: 'dana' })
    expect(q).not.toMatch(/secret/i)
    expect(q).toContain('r=otzaria')
    expect(decodeURIComponent(q)).toContain('a=@me')
    expect(q).not.toMatch(/dana/i)
  })

  test('כל המאגרים פרטיים: הקישור לא מזכיר אף מאגר (ברירת מחדל אצל המקבל)', () => {
    const q = buildHubQuery(state('issues', { repos: ['private-a'] }), { omitRepos: ['private-a'] })
    expect(q).toBe('')
  })
})

describe('תת-תצוגה (sv)', () => {
  test('round trip: תת-תצוגה תקפה נשמרת; לא תקפה / ברירת מחדל — לא נכתבת', () => {
    const q = buildHubQuery({ ...state('my-tasks'), sub: 'waitingOnMe' })
    expect(q).toBe('tab=my-tasks&sv=waitingOnMe')
    expect(parseHubUrl(q)).toMatchObject({ tab: 'my-tasks', sub: 'waitingOnMe' })
    expect(parseHubUrl('tab=my-tasks&sv=nope').sub).toBe('all')
    expect(parseHubUrl('tab=issues&sv=waitingOnMe').sub).toBe('all')
    expect(buildHubQuery({ ...state('my-tasks'), sub: 'all' })).toBe('tab=my-tasks')
  })
  test('קבוצות של משימות פנויות', () => {
    expect(parseHubUrl('tab=free&sv=starter').sub).toBe('starter')
  })
  test('sameHubState מבחין בתת-תצוגה', () => {
    expect(sameHubState({ ...state('my-prs'), sub: 'all' }, { ...state('my-prs'), sub: 'team' })).toBe(false)
  })
})

describe('stateForTab / hubUrl', () => {
  test('מעבר לשונית: ברירות המחדל שלה עם אותה בחירת מאגרים', () => {
    const next = stateForTab('done', { ...defaultFilters(), repos: ['otzaria'], q: 'ישן' })
    expect(next.tab).toBe('done')
    expect(next.filters.state).toBe('closed')
    expect(next.filters.repos).toEqual(['otzaria'])
    expect(next.filters.q).toBe('')
  })
  test('hubUrl', () => {
    expect(hubUrl('/library/developers/work', '')).toBe('/library/developers/work')
    expect(hubUrl('/library/developers/work', 'q=1')).toBe('/library/developers/work?q=1')
  })
})
