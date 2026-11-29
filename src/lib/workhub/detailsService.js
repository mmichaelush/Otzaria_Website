/**
 * טעינת פרטי משימה (שרת בלבד, קריאה בלבד): שערי הנראות (אותו createRepoAccess כמו רשימת לוח העבודה), שאילתת GraphQL אחת,
 * והרכבת התשובה (details.js). כל I/O נוסף (תפיסה, דיווח, יומן האתר, הרשאת הצופה) מוזרק — בבדיקות אין רשת ואין מסד.
 *
 * מאגר שהצופה לא רואה ומשימה שאינה קיימת נראים זהה (404 not_found): אין הבדל שמגלה מאגרים פרטיים.
 */
import { activeClaim } from '../devhubActions/claims.js'
import { actionsWriteToken, isActionsEnabled, isDryRunForced } from '../devhubActions/flags.js'
import { WorkRequestError } from './fetch.js'
import { DETAILS_ERROR_TEXT } from './detailsLabels.js'
import { buildDetails, commentsQuery, commentsView, issueDetailsQuery, prDetailsQuery } from './details.js'
import { createModelContext } from './model.js'
import { listVisibleRepos } from './repos.js'

const notFound = () => new WorkRequestError('not_found', DETAILS_ERROR_TEXT.not_found, 404)

/** GitHub עונה על מספר שאינו קיים בשגיאת GraphQL ("Could not resolve to an Issue...") — זה "לא נמצא", לא כשל טעינה */
async function readNode(fn) {
  try {
    return await fn()
  } catch (error) {
    if (/Could not resolve to an? (?:Issue|PullRequest|Repository)/i.test(String(error?.message))) throw notFound()
    throw error
  }
}

const nodeKey = (kind) => (kind === 'pr' ? 'pullRequest' : 'issue')

/** הצומת שחזר מ-GitHub חייב להיות במאגר ובארגון שביקשנו (אחרי העברה GitHub עלול להחזיר מיקום אחר) */
function matches(node, org, repo, number) {
  return node?.id && node.number === number && node.repository?.name?.toLowerCase() === repo.toLowerCase() && node.repository?.owner?.login?.toLowerCase() === org.toLowerCase()
}

/**
 * @param {object} p
 * @param {{ graphql: Function, rest: Function }} p.github
 * @param {{ canSee: (repo:string)=>Promise<boolean> }} p.access
 * @param {string} p.org
 * @param {{ repo: string, number: number, kind: 'issue'|'pr', refresh?: boolean }} p.target
 * @param {{ login: string|null, hasRole: boolean }} p.viewer  hasRole — hasAppReportsAccess מה-DB
 * @param {{
 *   getClaimDoc?: (nodeId:string) => Promise<any>,  רשומת התפיסה הגולמית (טבלת הבקרה, לפי ה-node id)
 *   getViewerPermission?: (repo:string, login:string) => Promise<string|null>,
 *   findReports?: (q:{repo:string, number:number, nodeId:string}) => Promise<any[]>,
 *   getOpsDocs?: (sourceRef:string) => Promise<any[]>,
 *   env?: object,
 * }} [p.deps]
 */
export async function loadWorkDetails({ github, access, org, target, viewer, deps = {}, catalogRepos = [], milestoneData = { mappings: [] }, now = Date.now }) {
  const { repo, number, kind, refresh = false } = target
  if (!(await access.canSee(repo))) throw notFound()

  const query = kind === 'pr' ? prDetailsQuery({ nonce: refresh ? now() : '' }) : issueDetailsQuery({ nonce: refresh ? now() : '' })
  const data = await readNode(() => github.graphql(query, { owner: org, name: repo, number, meta: Boolean(viewer.hasRole) }))
  const node = data?.repository?.[nodeKey(kind)]
  if (!matches(node, org, repo, number)) throw notFound()

  const { repos: visibleRepos } = await listVisibleRepos({ github, access, org, catalogRepos, now: now() })
  const ctx = createModelContext({ org, repos: visibleRepos, milestoneData })

  // I/O נוסף: כל כשל כאן מפחית פונקציונליות, לא מפיל את הפרטים
  const quiet = async (fn, fallback) => { try { return (await fn()) ?? fallback } catch { return fallback } }
  const claimDoc = kind === 'issue' && deps.getClaimDoc ? await quiet(() => deps.getClaimDoc(node.id), null) : null
  const claim = activeClaim(claimDoc)
  const permission = viewer.login && deps.getViewerPermission ? await quiet(() => deps.getViewerPermission(repo, viewer.login), null) : null
  const reports = viewer.hasRole && kind === 'issue' && deps.findReports ? await quiet(() => deps.findReports({ repo, number, nodeId: node.id }), []) : []
  const opsDocs = viewer.hasRole && kind === 'issue' && deps.getOpsDocs ? await quiet(() => deps.getOpsDocs(`${org}/${repo}#${number}`), []) : []

  const details = buildDetails({
    kind, node, repo, ctx, claim, claimDoc, reports, opsDocs, visibleRepos, repoNode: data.repository,
    viewer: { login: viewer.login, hasRole: Boolean(viewer.hasRole), permission, env: deps.env },
  })
  const env = deps.env || process.env
  return {
    ...details,
    viewer: { login: viewer.login, hasRole: Boolean(viewer.hasRole), permission },
    // מצב הכתיבה בשרת: dryRun=true — כל פעולה תחזיר תצוגה מקדימה בלבד ולא תיכתב ל-GitHub (הממשק חייב לומר זאת)
    writeMode: { actionsEnabled: isActionsEnabled(env), dryRun: isDryRunForced(env) || !actionsWriteToken(env) },
    fetchedAt: new Date(now()).toISOString(),
  }
}

/** עמוד תגובות אחד — אותם שערי נראות, אותו 404 אחיד */
export async function loadWorkComments({ github, access, org, target, viewer = { hasRole: false } }) {
  const { repo, number, kind, cursor = null, refresh = false } = target
  if (!(await access.canSee(repo))) throw notFound()
  const data = await readNode(() => github.graphql(commentsQuery(kind, { nonce: refresh ? Date.now() : '' }), { owner: org, name: repo, number, after: cursor }))
  const node = data?.repository?.[nodeKey(kind)]
  if (!node?.comments) throw notFound()
  return { kind, comments: commentsView(node.comments, { hideReportLinks: !viewer.hasRole }), fetchedAt: new Date().toISOString() }
}
