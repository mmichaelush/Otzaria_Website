// לוח העבודה (Work Hub): כל ה-issues וה-PR של הארגון, בעברית, עם סינון / מיון / קיבוץ / תצוגות שמורות.
// כאן (שרת) רק מה שחייב להיות מוגבל-הרשאה: המאגרים שהצופה רשאי לראות (שמות בלבד; בלי נתוני פריטים), זהות ה-GitHub שלו וההעדפות שלו.
// הפריטים עצמם נטענים בלקוח, בהדרגה, מ-/api/developers/work — כך שהמסך מצטייר מיד גם כש-GitHub איטי.
// מאחורי DEVELOPER_HUB_ENABLED כמו כל האזור (layout + proxy); בלי GITHUB_DEVHUB_TOKEN — "לא מוגדר".
import HubShell from '@/components/devhub/work/HubShell'
import { toSearchString } from '@/components/devhub/work/urlState'
import { GithubLoadError, GithubNotConfigured } from '@/components/developers/GithubStates'
import catalog from '@/data/developers/catalog.json'
import connectDB from '@/lib/db'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { devhubDeveloperUser, devhubGithubContext } from '@/lib/devhub/serverContext'
import { isActionsEnabled } from '@/lib/devhubActions/flags'
import { listVisibleRepos } from '@/lib/workhub/repos'
import { createPrefsStore } from '@/lib/workhub/prefsStore'
import WorkHubPrefs from '@/models/WorkHubPrefs'

const SECTION = 'לוח העבודה'

/** ההעדפות נטענות עם הדף (בלי מפל בקשות בלקוח). כשל — null: הלקוח ינסה שוב דרך ה-API ויציג הודעה */
async function loadPrefs(userId) {
  if (!userId) return null
  try {
    await connectDB()
    return await createPrefsStore(WorkHubPrefs).get(String(userId))
  } catch (error) {
    console.error('[workhub] prefs preload failed:', error?.message)
    return null
  }
}

/** כתיבה (פעולות בחלונית הפרטים) רק כשחבילת הפעולות פועלת, ורק למפתח / מנהל כללי */
async function canWriteActions(session) {
  if (!isActionsEnabled()) return false
  try {
    return Boolean(await devhubDeveloperUser(session))
  } catch {
    return false
  }
}

export default async function DevelopersWorkPage({ searchParams }) {
  const ctx = await devhubGithubContext()
  if (!ctx.configured) return <GithubNotConfigured section={SECTION} />

  let repos
  try {
    ({ repos } = await listVisibleRepos({ github: ctx.github, access: ctx.access, org: ctx.config.org, catalogRepos: catalog.repos }))
  } catch (error) {
    console.error('[workhub] repo list failed:', error?.message)
    return <GithubLoadError section={SECTION} error={githubErrorInfo(error)} />
  }

  const [initialPrefs, canWrite, params] = await Promise.all([
    loadPrefs(ctx.session?.user?.id),
    canWriteActions(ctx.session),
    searchParams,
  ])

  return (
    <HubShell
      repos={repos}
      viewer={{ login: ctx.identity?.login ?? null, canWrite, identityAvailable: true }}
      initialQuery={toSearchString(params || {})}
      initialPrefs={initialPrefs}
    />
  )
}
