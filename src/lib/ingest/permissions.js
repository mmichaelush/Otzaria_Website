/**
 * מודל ההרשאות של שירות הקליטה (הנחות לפני יצירת ה-GitHub App; שום אפליקציה לא נוצרה).
 *
 * 1. מינימום הרשאות לאפליקציה `Otzaria Project Sync`: Metadata, Issues, Pull requests, Checks, Actions = read (Repository);
 *    Projects = read & write (Organization). אין Contents, Administration, Members, Secrets, Workflows, ואין Issues/Pull
 *    requests write: השירות לא כותב תוויות, הערות, סטטוס issue או כל דבר בתוך מאגר. כתיבה היא רק ל-Projects.
 * 2. הרשאת האפליקציה לעולם לא מרחיבה הרשאת משתמש. האפליקציה רואה את כל המאגרים שהותקנה עליהם, והמשתמש לא. לכן:
 *    (א) רשומות הקליטה אינן מכילות כותרות, גופים או תוויות טקסטואליות, רק מזהים ומצבים;
 *    (ב) כל קריאה של האתר בשם צופה נעשית עם הרשאות הצופה עצמו (לא עם טוקן ההתקנה), וההרשאה האפקטיבית היא החיתוך
 *        user ∩ app (effectiveRepoAccess), לעולם לא האיחוד;
 *    (ג) הלוחות פרטיים, ו-GitHub עצמו מסתיר מצופה פריטים ממאגר שאינו רואה.
 * 3. התקנה על "All repositories" כדי שמאגר חדש יקלט (installation_repositories / repository.created). owner בלבד מתקין.
 */

export const APP_MANIFEST = Object.freeze({
  name: 'Otzaria Project Sync',
  repository: Object.freeze({ metadata: 'read', issues: 'read', pull_requests: 'read', checks: 'read', actions: 'read' }),
  organization: Object.freeze({ projects: 'write' }),
  events: Object.freeze(['issues', 'pull_request', 'repository', 'installation_repositories', 'projects_v2_item', 'pull_request_review', 'check_suite', 'workflow_run']),
  repositorySelection: 'all',
})

const ALLOWED = { repository: new Map(Object.entries(APP_MANIFEST.repository)), organization: new Map(Object.entries(APP_MANIFEST.organization)) }
const RANK = { read: 1, write: 2, admin: 3 }

/** בודק הצהרת הרשאות של אפליקציה מול המינימום: כל הרשאה נוספת או גבוהה יותר היא בעיה. */
export function validateAppPermissions(declared) {
  const problems = []
  for (const scope of ['repository', 'organization']) {
    for (const [perm, level] of Object.entries(declared?.[scope] ?? {})) {
      const max = ALLOWED[scope].get(perm)
      if (!max) problems.push({ code: 'extra_permission', scope, perm, level })
      else if ((RANK[level] ?? 99) > RANK[max]) problems.push({ code: 'permission_too_high', scope, perm, level, max })
    }
  }
  return { ok: problems.length === 0, problems }
}

/** ההרשאה האפקטיבית לצפייה במאגר: חיתוך. מאגר שהמשתמש לא רואה לא נחשף גם אם לאפליקציה יש גישה אליו. */
export function effectiveRepoAccess(userRepoNodeIds, appRepoNodeIds) {
  const app = new Set(appRepoNodeIds)
  return new Set([...userRepoNodeIds].filter((id) => app.has(id)))
}

/** מסנן רשומות לפי הרשאת הצופה (לא לפי הרשאת האפליקציה). */
export function filterForViewer(records, viewerRepoNodeIds) {
  const ok = new Set(viewerRepoNodeIds)
  return records.filter((r) => ok.has(r.repoNodeId))
}
