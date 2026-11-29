/**
 * מקביליות מוגבלת. אותו דפוס כמו mapLimit ב-devhub/resolvedQueue.js (שם הוא פרטי לקובץ, ולכן לא ייבוא):
 * התוצאות בסדר הקלט, ועד `limit` עובדים במקביל.
 */
export const GRAPHQL_CONCURRENCY = 3

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker))
  return out
}
