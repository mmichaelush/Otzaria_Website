/**
 * שורות הרשימה אחרי applyView: רשימה שטוחה של שורות קבוצה ושורות פריט (כך שחלון השורות עובד על מערך אחד),
 * וקבוצות מכווצות מדלגות על הפריטים שלהן. טהור, נבדק ב-rows.test.js.
 */

export const itemId = (item) => item.nodeId || item.key

/**
 * @param {{ items: object[], groups: {key:string,label:string,items:object[],series?:string|null}[]|null }} view  תוצאת applyView
 * @param {ReadonlySet<string>} [collapsed] מפתחות קבוצות מכווצות
 * @returns {({ type: 'group', key: string, label: string, count: number, collapsed: boolean, series: string|null } | { type: 'item', id: string, item: object })[]}
 */
export function buildRows(view, collapsed = new Set()) {
  if (!view.groups) return view.items.map((item) => ({ type: 'item', id: itemId(item), item }))
  const rows = []
  for (const g of view.groups) {
    const isCollapsed = collapsed.has(g.key)
    rows.push({ type: 'group', key: g.key, label: g.label, count: g.items.length, collapsed: isCollapsed, series: g.series ?? null })
    if (!isCollapsed) for (const item of g.items) rows.push({ type: 'item', id: itemId(item), item })
  }
  return rows
}

/** האם יש בפריטים לפחות אחד עם קישור לדיווח (העמודה מוצגת רק אז) */
export const hasReportLinks = (items) => items.some((i) => i.reportLink)

/** אילו עמודות תלויות-נתון יש מה להציג: קישור דיווח, הקשר אישי (mine), קבוצת משימה פנויה (free) */
export const dataPresence = (items) => ({
  report: hasReportLinks(items),
  mine: items.some((i) => i.mine),
  free: items.some((i) => i.free),
})

/** מפת פריטים לפי מזהה */
export function indexItems(items) {
  const map = new Map()
  for (const it of items) map.set(itemId(it), it)
  return map
}

/** מספר שורות הפריט (בלי כותרות קבוצה) */
export const countItemRows = (rows) => rows.reduce((n, r) => n + (r.type === 'item' ? 1 : 0), 0)
