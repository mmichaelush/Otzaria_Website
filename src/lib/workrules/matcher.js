/**
 * התאמת כלל לפריט (WorkItem של issue) — טהור. מחזיר גם הסבר לכל תנאי (למה התאים / למה לא), לתצוגה המקדימה.
 * כל התנאים שצוינו ב-AND; ערכים ברשימה ב-OR. השוואת מאגר ותוויות — בלי הבדל אותיות.
 */
const lower = (s) => String(s ?? '').toLowerCase()
const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v])

/**
 * מקור הדיווח: item.reportSource אם סופק; אחרת — תווית from-app / auto-report או reportLink = דיווח מהתוכנה;
 * אחרת 'github'. (פורום/אתר מסופקים רק במפורש — לא מנחשים.)
 */
export function reportSourceOf(item) {
  if (item.reportSource) return item.reportSource
  const labels = (item.labels || []).map(lower)
  if (labels.includes('from-app') || labels.includes('auto-report') || item.reportLink) return 'app'
  return 'github'
}

/**
 * @param {object} rule
 * @param {object} item  WorkItem
 * @returns {{ matched: boolean, checks: Array<{ condition: string, ok: boolean, he: string }> }}
 */
export function matchRule(rule, item) {
  const c = rule.conditions || {}
  const labels = new Set((item.labels || []).map(lower))
  const checks = []
  const check = (condition, ok, he) => checks.push({ condition, ok: Boolean(ok), he })

  if ('repo' in c) {
    const repos = list(c.repo).map(lower)
    check('repo', repos.includes(lower(item.repo)), `מאגר ${item.repo} ${repos.includes(lower(item.repo)) ? 'ברשימה' : 'לא ברשימה'} (${list(c.repo).join(', ')})`)
  }
  if ('label' in c) check('label', labels.has(lower(c.label)), `${labels.has(lower(c.label)) ? 'יש' : 'אין'} תווית "${c.label}"`)
  if ('labels' in c) {
    const { all, any, none } = c.labels
    if (all) { const miss = all.filter((l) => !labels.has(lower(l))); check('labels.all', !miss.length, miss.length ? `חסרות תוויות: ${miss.join(', ')}` : 'כל התוויות הנדרשות קיימות') }
    if (any) { const hit = any.filter((l) => labels.has(lower(l))); check('labels.any', hit.length > 0, hit.length ? `יש לפחות תווית אחת: ${hit.join(', ')}` : `אין אף אחת מהתוויות: ${any.join(', ')}`) }
    if (none) { const hit = none.filter((l) => labels.has(lower(l))); check('labels.none', !hit.length, hit.length ? `יש תוויות אסורות: ${hit.join(', ')}` : 'אין תוויות אסורות') }
  }
  if ('repoLabel' in c) {
    const pairs = list(c.repoLabel)
    const hit = pairs.find((p) => lower(p.repo) === lower(item.repo) && labels.has(lower(p.label)))
    check('repoLabel', hit, hit ? `מאגר ${hit.repo} עם התווית "${hit.label}"` : 'אין צירוף מאגר+תווית תואם')
  }
  if ('issueType' in c) { const t = list(c.issueType); check('issueType', t.includes(item.issueType), `סוג ${item.issueType ?? 'לא ידוע'} ${t.includes(item.issueType) ? 'תואם' : 'לא תואם'} (${t.join(', ')})`) }
  if ('area' in c) { const a = list(c.area); check('area', a.includes(item.area), `תחום ${item.area ?? 'לא נקבע'} ${a.includes(item.area) ? 'תואם' : 'לא תואם'} (${a.join(', ')})`) }
  if ('reportSource' in c) { const s = list(c.reportSource); const v = reportSourceOf(item); check('reportSource', s.includes(v), `מקור הדיווח ${v} ${s.includes(v) ? 'תואם' : 'לא תואם'} (${s.join(', ')})`) }
  if ('itemSource' in c) { const s = list(c.itemSource); check('itemSource', s.includes(item.source), `יוצר הפריט ${item.source ?? 'לא ידוע'} ${s.includes(item.source) ? 'תואם' : 'לא תואם'} (${s.join(', ')})`) }

  return { matched: checks.length > 0 && checks.every((x) => x.ok), checks }
}
