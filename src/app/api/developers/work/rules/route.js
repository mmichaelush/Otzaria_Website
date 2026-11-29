// GET /api/developers/work/rules — רשימת כללי העבודה (מקובץ ההגדרות הגרסתי src/lib/workrules/rules.default.json), קריאה בלבד.
// כבוי כברירת מחדל (DEVELOPER_HUB_WORKRULES_ENABLED + DEVELOPER_HUB_ENABLED): 404. הגישה: מפתח / מנהל כללי, מהתפקיד ב-DB.
// התשובה תלוית-משתמש (הרשאות): private, no-store.
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import defaultRules from '@/lib/workrules/rules.default.json'
import { handleRulesList } from '@/lib/workrules/handler'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store' }

export async function GET(request) {
  try {
    const result = await handleRulesList({ request }, {
      config: defaultRules,
      getSession: () => getServerSession(authOptions),
      loadUser: async (sessionUser) => {
        await connectDB()
        return User.findById(sessionUser.id).select('role roles').lean()
      },
    })
    return Response.json(result.body, { status: result.status, headers: NO_STORE })
  } catch {
    console.error('[workrules] list failed')
    return Response.json({ ok: false, error: 'server_error', message: 'הבקשה נכשלה.' }, { status: 500, headers: NO_STORE })
  }
}
