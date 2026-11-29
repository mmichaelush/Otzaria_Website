// סיווג תשובות השרת לתוצאה בממשק, ועדכון אופטימי: "בוצע" רק על ok+done; אחרת לעולם לא.
import { describe, expect, test } from 'vitest'
import { DRY_RUN_TEXT, applyOptimistic, classifyResponse } from './outcome'

describe('classifyResponse', () => {
  test('done: רק ok:true + result:done; replay מנוסח כ"כבר בוצע"', () => {
    const o = classifyResponse(200, { ok: true, result: 'done', warnings: [{ he: 'x' }] })
    expect([o.kind, o.writes]).toEqual(['done', true])
    expect(o.warnings).toHaveLength(1)
    expect(classifyResponse(200, { ok: true, result: 'done', replay: true }).message).toMatch(/כבר בוצע/)
    expect(classifyResponse(200, { ok: true }).kind).not.toBe('done')
    expect(classifyResponse(200, { result: 'done' }).kind).not.toBe('done')
  })

  test('dry-run: לא נכתב דבר, ההודעה אומרת זאת במפורש, והתוכנית מוחזרת', () => {
    const o = classifyResponse(200, { ok: true, result: 'dry-run', plan: [{ description: 'שיוך' }], preview: { notes: ['n'] } })
    expect(o.kind).toBe('dry-run')
    expect(o.writes).toBe(false)
    expect(o.message).toBe(DRY_RUN_TEXT)
    expect(o.plan).toHaveLength(1)
  })

  test('noop, התנגשות (עם הערך הנוכחי), תפיסה שאבדה (עם התופס), והועברה', () => {
    expect(classifyResponse(200, { ok: true, result: 'noop' }).kind).toBe('noop')
    const c = classifyResponse(409, { ok: false, error: 'conflict', current: ['a'] })
    expect([c.kind, c.current, c.writes]).toEqual(['conflict', ['a'], false])
    const l = classifyResponse(409, { ok: false, error: 'claim_held', message: 'נתפסה', holder: 'dana' })
    expect([l.kind, l.holder]).toEqual(['claim-lost', 'dana'])
    expect(classifyResponse(409, { ok: false, error: 'claim_lost', message: 'מישהו אחר תפס' }).kind).toBe('claim-lost')
    expect(classifyResponse(409, { ok: false, error: 'moved', message: 'הועבר' }).kind).toBe('moved')
  })

  test('סירובים עם הסבר מהשרת: Issues כבויים, הרשאה, קצב', () => {
    const r = classifyResponse(409, { ok: false, error: 'target_issues_disabled', message: 'Issues כבויים' })
    expect([r.kind, r.message, r.writes]).toEqual(['refused', 'Issues כבויים', false])
    expect(classifyResponse(403, { ok: false, error: 'github_permission', message: 'אין הרשאה' }).kind).toBe('denied')
    const rl = classifyResponse(429, { ok: false, error: 'rate_limited', message: 'יותר מדי' })
    expect([rl.kind, rl.retryable]).toEqual(['rate-limited', true])
  })

  test('כשל חלקי: כותב (חלק נוצר) וניתן לנסות שוב', () => {
    const p = classifyResponse(502, { ok: false, error: 'partial_failure', message: 'חלקי', partial: { created: [{ repo: 'a', number: 1 }], failed: [{ repo: 'b', title: 't' }] } })
    expect([p.kind, p.writes, p.retryable]).toEqual(['partial', true, true])
    expect(p.partial.failed).toHaveLength(1)
  })

  test('תוצאה לא ודאית: אין חיבור, execution_unknown, uncertain — מותר לשלוח שוב באותו מפתח, ולא נאמר "בוצע"', () => {
    for (const [s, b] of [[0, null], [502, { ok: false, error: 'execution_unknown', message: 'לא ניתן לאמת' }], [502, { ok: false, error: 'github_unavailable', uncertain: true }], [500, { error: 'server_error', message: 'x' }]]) {
      const o = classifyResponse(s, b)
      expect(o.kind, JSON.stringify(b)).toBe('uncertain')
      expect(o.retryable).toBe(true)
    }
    expect(classifyResponse(502, { ok: false, error: 'github_unavailable', uncertain: false }).kind).toBe('error')
  })
})

describe('applyOptimistic', () => {
  const details = {
    item: { labels: ['bug'], assignees: ['dana'], priority: 'P1', status: 'בעבודה', draft: true, milestone: null, claim: null },
    expected: { 'set-labels': ['bug'], 'set-pr-labels': ['bug'], assign: ['dana'], 'assign-self': ['dana'], 'release-task': { assignees: ['dana'], claim: null } },
    viewer: { login: 'ypl' },
    repoMeta: { milestones: [{ number: 4, title: '1.10.0', dueOn: null }] },
  }
  test('תוויות: מתעדכנת התצוגה וגם ה-expected (שינוי שני לא מתנגש מדומה)', () => {
    const next = applyOptimistic(details, 'set-labels', { add: ['x'], remove: ['bug'] })
    expect(next.item.labels).toEqual(['x'])
    expect(next.expected['set-labels']).toEqual(['x'])
    expect(details.item.labels).toEqual(['bug']) // הקלט לא השתנה
  })
  test('שיוך עצמי / שחרור / הסרת משויך אחר', () => {
    expect(applyOptimistic(details, 'assign-self', {}).item.assignees).toEqual(['dana', 'ypl'])
    expect(applyOptimistic(details, 'release-task', { assignee: 'dana' }).item.assignees).toEqual([])
    expect(applyOptimistic(details, 'assign', { assignee: 'avi' }).expected.assign).toEqual(['avi', 'dana'])
  })
  test('עדיפות, סטטוס, גרסת יעד וטיוטה', () => {
    expect(applyOptimistic(details, 'set-priority', { value: 'Urgent' }).item.priority).toBe('P0')
    expect(applyOptimistic(details, 'set-status', { value: 'הושלם' }).item.status).toBe('הושלם')
    expect(applyOptimistic(details, 'set-milestone', { value: 4 }).item.milestone).toEqual({ title: '1.10.0', dueOn: null, number: 4 })
    expect(applyOptimistic(details, 'toggle-pr-draft', { value: 'ready' }).item.draft).toBe(false)
  })
  test('פעולות מורכבות (העברה, פיצול, קישורים) — בלי עדכון אופטימי', () => {
    for (const id of ['transfer-issue', 'split-issue', 'link-pr-to-issue', 'clone-issue']) expect(applyOptimistic(details, id, {})).toBe(details)
  })
})
