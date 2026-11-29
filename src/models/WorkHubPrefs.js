import mongoose from 'mongoose'

// העדפות ממשק של לוח העבודה (Work Hub) למשתמש אחד: מועדפים, קבוצות מאגרים, תצוגות שמורות, הסינון האחרון.
// העדפות תצוגה בלבד — לא משימות (GitHub הוא מקור האמת). מפתח: מזהה המשתמש של NextAuth (session.user.id).
// ולידציה וגבולות גודל: src/lib/workhub/prefs.js; גישה: src/lib/workhub/prefsStore.js.
const WorkHubPrefsSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, unique: true, maxlength: 64 },
    favorites: { type: [String], default: [] },
    repoGroups: { type: [new mongoose.Schema({ id: String, name: String, repos: [String] }, { _id: false })], default: [] },
    savedViews: { type: [new mongoose.Schema({ id: String, name: String, kind: String, query: String }, { _id: false })], default: [] },
    lastFilter: { type: new mongoose.Schema({ kind: String, query: String }, { _id: false }), default: null },
    // מספר גרסה לזיהוי כתיבה מקבילה משני לשוניות (optimistic concurrency)
    rev: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'workhub_prefs' }
)

export default mongoose.models.WorkHubPrefs || mongoose.model('WorkHubPrefs', WorkHubPrefsSchema)
