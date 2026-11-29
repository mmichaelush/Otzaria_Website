/**
 * חלון שורות לטבלה צפופה: מעל WINDOW_THRESHOLD שורות מצויר רק הטווח הנראה (+ שוליים) ושתי שורות רווח באורך
 * השורות שלא צוירו, בגובה שורה קבוע. טהור, נבדק ב-windowing.test.js.
 * הגלילה היא גלילת הדף: scrollOffset = כמה מראש הטבלה כבר גלל מעל החלון (0 כשהראש עוד בתוך החלון).
 */
export const WINDOW_THRESHOLD = 300
export const TABLE_ROW_HEIGHT = 56
export const WINDOW_OVERSCAN = 10
/** כמה כרטיסים מוצגים בכל פעם בתצוגת הטלפון (בלי חלון — גובה כרטיס משתנה) */
export const CARD_PAGE_SIZE = 60

/**
 * @returns {{ start: number, end: number, padTop: number, padBottom: number }} end בלעדי
 */
export function computeWindow({ count, rowHeight = TABLE_ROW_HEIGHT, scrollOffset = 0, viewportHeight = 800, overscan = WINDOW_OVERSCAN, threshold = WINDOW_THRESHOLD }) {
  if (count <= threshold) return { start: 0, end: count, padTop: 0, padBottom: 0 }
  const first = Math.floor(Math.max(0, scrollOffset) / rowHeight)
  const last = Math.ceil((Math.max(0, scrollOffset) + viewportHeight) / rowHeight)
  const start = Math.min(Math.max(0, first - overscan), Math.max(0, count - 1))
  const end = Math.min(count, Math.max(start + 1, last + overscan))
  return { start, end, padTop: start * rowHeight, padBottom: (count - end) * rowHeight }
}
