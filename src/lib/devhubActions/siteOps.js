/**
 * צעדי "אתר" של פעולות ה-claim (kind:'site') — מבוצעים אחרי כתיבות ה-GitHub של התוכנית, מול טבלת הבקרה (claims.js).
 * כל צעד מחזיר {ok:true} או {ok:false, error, message, holder} — ה-handler הופך כשל ל-409 עם ההודעה בעברית.
 */
export function createSiteOps({ claims }) {
  return {
    async 'claim-acquire'(step) {
      const r = await claims.acquire({ workId: step.workId, by: step.by, repo: step.repo, number: step.number })
      if (r.ok) return { ok: true }
      if (r.reason === 'quota') return { ok: false, error: 'claim_quota', message: `הגעת למכסה של ${r.limit} משימות תפוסות בו-זמנית. שחררו משימה לפני שתופסים עוד.` }
      return { ok: false, error: 'claim_lost', holder: r.holder, message: r.holder ? `מישהו אחר (@${r.holder}) תפס את המשימה רגע לפניך — היא לא נשמרה על שמך.` : undefined }
    },
    async 'claim-release'(step, { actorLogin }) {
      const r = await claims.release({ workId: step.workId, expectedBy: step.expectedBy, actor: actorLogin, reason: step.reason })
      return r.ok ? { ok: true } : { ok: false, error: 'claim_lost', holder: r.holder, message: 'התפיסה השתנתה בינתיים בידי מישהו אחר. רעננו ובדקו.' }
    },
    async 'claim-handover'(step, { actorLogin }) {
      const r = await claims.handover({ workId: step.workId, expectedBy: step.expectedBy, to: step.to, actor: actorLogin })
      if (r.ok) return { ok: true }
      if (r.reason === 'quota') return { ok: false, error: 'claim_quota', holder: r.holder, message: `ל-@${step.to} כבר יש ${r.limit} משימות תפוסות — לא ניתן להעביר אליו עוד.` }
      return { ok: false, error: 'claim_lost', holder: r.holder, message: 'התפיסה השתנתה בינתיים בידי מישהו אחר. רעננו ובדקו.' }
    },
  }
}
