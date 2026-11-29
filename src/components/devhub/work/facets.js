/**
 * אפשרויות המסננים הרב-ערכיים (עם מונים) מתוך הפריטים שנטענו — עטיפה דקה מעל facetCounts / FACET_GETTERS של filters.js
 * (בלי לשכפל לוגיקה): כאן רק תוויות לתצוגה, ערך "ללא", ו"אפשרויות שנבחרו וכבר אין להן פריטים". נבדק ב-facets.test.js.
 */
import { INFERRED_LABEL } from '@/lib/devhub/catalog'
import { FACET_GETTERS, ME, NONE_VALUE, PR_STATE_VALUES, SOURCE_VALUES, WAITING_VALUES, facetCounts, versionKeyOf } from '@/lib/workhub/filters'
import { NO_VALUE_LABEL, NO_VERSION_LABEL, PRIORITY_LABELS, PR_STATE_LABELS, SOURCE_LABELS, WAITING_ON_LABELS } from '@/lib/workhub/labels'

export const MAX_FACET_OPTIONS = 100

/** @type {Record<string, { kinds: ('issues'|'prs')[], legend: string, none?: boolean, ltr?: boolean }>} */
export const FACET_SPECS = Object.freeze({
  assignees: { kinds: ['issues', 'prs'], legend: 'אחראים', none: false, ltr: true },
  maintainers: { kinds: ['issues', 'prs'], legend: `מתחזק אחראי (${INFERRED_LABEL})`, ltr: true },
  labels: { kinds: ['issues', 'prs'], legend: 'תוויות', ltr: true },
  types: { kinds: ['issues'], legend: 'סוג', none: true },
  priorities: { kinds: ['issues'], legend: 'עדיפות', none: true },
  statuses: { kinds: ['issues'], legend: 'שלב', none: true },
  areas: { kinds: ['issues', 'prs'], legend: 'תחום', none: true },
  versions: { kinds: ['issues', 'prs'], legend: 'גרסת יעד', none: true },
  prStates: { kinds: ['issues', 'prs'], legend: 'מצב ה-PR', none: false },
  sources: { kinds: ['issues', 'prs'], legend: 'מקור', none: false },
  waiting: { kinds: ['issues', 'prs'], legend: 'ממתין ל', none: false },
})

const FIXED = {
  prStates: { values: PR_STATE_VALUES, labels: PR_STATE_LABELS },
  sources: { values: SOURCE_VALUES, labels: SOURCE_LABELS },
  waiting: { values: WAITING_VALUES, labels: WAITING_ON_LABELS },
}

const maintainerGetter = (i) => [...(i.maintainers || []).map((m) => m.login), ...(i.requestedReviewers || [])]

function versionLabels(items) {
  const map = new Map()
  for (const it of items) {
    if (!it.version) continue
    const key = versionKeyOf(it)
    if (!map.has(key)) {
      const v = it.version
      map.set(key, `${v.orgVersion || v.canonical || v.raw}${v.series ? ` (${v.series})` : ''}`)
    }
  }
  return map
}

/**
 * @param {object[]} items  כל הפריטים שנטענו (לפני סינון)
 * @param {{ kind: 'issues'|'prs', filters: object, viewerLogin?: string|null }} ctx
 * @returns {Record<string, { value: string, label: string, count: number }[]>}
 */
export function buildFacets(items, { kind, filters, viewerLogin = null }) {
  const out = {}
  const vLabels = versionLabels(items)
  for (const [field, spec] of Object.entries(FACET_SPECS)) {
    if (!spec.kinds.includes(kind)) continue
    const selected = filters[field] || []
    let options
    if (FIXED[field]) {
      const { values, labels } = FIXED[field]
      const counts = new Map(facetCounts(items, FACET_GETTERS[field]).map((c) => [c.value, c.count]))
      options = values.map((v) => ({ value: v, label: labels[v] || v, count: counts.get(v) || 0 }))
    } else {
      const getter = field === 'maintainers' ? maintainerGetter : FACET_GETTERS[field]
      const counts = facetCounts(items, getter, { countNone: Boolean(spec.none) })
      const labelOf = (v) => {
        if (v === NONE_VALUE) return field === 'versions' ? NO_VERSION_LABEL : NO_VALUE_LABEL
        if (field === 'priorities') return PRIORITY_LABELS[v] || v
        if (field === 'versions') return vLabels.get(v) || v
        return v
      }
      options = counts.slice(0, MAX_FACET_OPTIONS).map((c) => ({ value: c.value, label: labelOf(c.value), count: c.count }))
      // ערך שנבחר (למשל מהכתובת) אבל אין לו פריטים בנתונים — נשאר גלוי, כדי שאפשר יהיה לבטל אותו
      for (const v of selected) {
        if (!options.some((o) => o.value.toLowerCase() === String(v).toLowerCase())) options.push({ value: v, label: labelOf(v), count: 0 })
      }
    }
    if ((field === 'assignees' || field === 'maintainers') && viewerLogin) {
      const me = { value: ME, label: 'אני', count: items.filter((i) => (field === 'assignees' ? (i.assignees || []) : maintainerGetter(i)).some((a) => String(a).toLowerCase() === viewerLogin.toLowerCase())).length }
      options = [me, ...options.filter((o) => o.value.toLowerCase() !== viewerLogin.toLowerCase())]
    }
    out[field] = options
  }
  return out
}

/** האם ערך מסומן (השוואה לא תלויית רישיות — כמו בנרמול של assignees / maintainers / repos) */
export const isSelected = (list, value) => (list || []).some((v) => String(v).toLowerCase() === String(value).toLowerCase())

/** הוספה / הסרה של ערך ברשימה מסוננת (לא תלוי רישיות) */
export function toggleValue(list, value) {
  const has = isSelected(list, value)
  return has ? (list || []).filter((v) => String(v).toLowerCase() !== String(value).toLowerCase()) : [...(list || []), value]
}
