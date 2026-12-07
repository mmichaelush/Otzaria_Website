# שירות הקליטה המרכזי (issues ו-PRs ← שני הלוחות)

קוד בלבד. **לא פרוס, לא מחובר לשום route, ולא נוצרה אפליקציה.** מקור התכנון: `50-PROJECT-CONFIGURATION.md` §15 במאגר הביקורת. GitHub נשאר מקור האמת; השירות כותב **רק ל-Projects** (לא לתוויות, הערות או issues).

## מבנה

| קובץ | תפקיד |
|---|---|
| `config.js` | תצורה מהסביבה. dry-run כברירת מחדל; תקרות קשיחות (500 כתיבות/שעה, 80/דקה, שנייה בין מוטציות) |
| `signature.js` | אימות `X-Hub-Signature-256` בזמן קבוע, נכשל סגור |
| `events.js` | webhook ← מעטפה מצומצמת ← החלה על המצב; `ingestItem` משותף ל-webhook/sweep/reconcile |
| `planner.js` | תכנון טהור: מדיניות קליטה, ניתוב לפי סוג, שדות, סטטוס, חסימת אירוע ישן |
| `repos.js` | רישום מאגרים לפי repo node id: חדש/שינוי שם/ארכוב/נמחק/לא נגיש/הועבר החוצה; מדיניות forks |
| `sync.js` | גילוי מאגרים, sweep עם סמנים, reconcile (מצטבר ושעתי), התראות |
| `executor.js`, `rateLimit.js`, `githubWriter.js` | הרצת התור: מכסה, מפסק מעגל, חזרה מכשל חלקי, dead letter, writer עם שתי מוטציות בלבד |
| `githubRead.js` | קריאה בלבד (`gh api -i -X GET`), דפדוף, בדיקת מכסה |
| `store.memory.js`, `store.mongo.js`, `fakeMongo.js` | ממשק אחסון + מימוש Mongo + test double (אותה סוויטת חוזה) |
| `permissions.js` | הרשאות מינימום לאפליקציה, חיתוך משתמש∩אפליקציה |
| `service.js` | הרכבה: `receiveWebhook`, `processInbox`, `sweep`, `reconcile`, `drain`, `health` |
| `../../../scripts/ingest-dry-run.mjs` | CLI קריאה בלבד מול הארגון החי |

## מתגים

- כתיבה ל-GitHub רק כש-`OTZ_INGEST_ENABLED=true` **וגם** `OTZ_INGEST_DRY_RUN=false`. כל ערך אחר = תכנון ולוג בלבד (`would_write` ביומן).
- כיבוי: `OTZ_INGEST_DISABLE=all` (הכל), או `issues,pull_request.closed` (סוגי אירוע); דגל `kill` באחסון (`service.setKill(true)`, בלי פריסה); השעיית ה-App ב-GitHub.
- `OTZ_INGEST_REPOS_ALLOW` / `_DENY` (deny גובר), `OTZ_INGEST_FORKS_ALLOW`, `OTZ_INGEST_EXCLUDE_LABELS` (ברירת מחדל `auto-report`; ריק = בלי החרגה), `OTZ_INGEST_WRITES_PER_HOUR` (ברירת מחדל 400, תקרה 500), `OTZ_INGEST_WRITES_PER_MINUTE` (60/80), `OTZ_INGEST_SPACING_MS` (1100, מינימום 1000), `OTZ_INGEST_CLOSED_WINDOW_DAYS` (30), `OTZ_INGEST_FORK_ACTIVITY_DAYS` (30).
- ערך פגום זורק שגיאה, לא ברירת מחדל שקטה.

## החלטות עיצוב

- **זהות:** nodeId של התוכן והמאגר. מפתח הרשומה `לוח:nodeId`; מספר הוא תצוגה בלבד. הכפילות נחסמת בשלוש שכבות: מזהה מסירה (7 ימים), רשומה לפי nodeId, ו-`opKey` בתור (+ `addProjectV2ItemById` אידמפוטנטי בעצמו).
- **ניתוב:** issue ← Issues, PR ← Pull Requests (`projectForKind`). ה-op נושא מפתח לוח ושם אפשרות; מזהי Project/שדה/אפשרות נפתרים רק מה-registry של אותו לוח ו-`assertOwnedBy` מוודא בעלות. סוג המזהה (I_/PR_) נבדק.
- **קליטה:** PR נקלט לפי מאגר היעד, בלי קשר לענף המקור. בוטים וסוכנים נקלטים עם `מקור` (אדם/אוטומציה/סוכן/לא ידוע). סגורים: רק לא-אוטומטיים בחלון 30 יום. Forks: רק ברשימה מפורשת או עם פריט פתוח של אדם/סוכן ב-30 הימים האחרונים. מאגר בארכיון: לא קולטים חדשים, הקיימים נשארים.
- **אירוע ישן:** לא מחזיר מצב אחורה (`updated_at`). מסירה לא-בסדר או חוזרת נותנת אותה תוצאה.
- **העברת issue:** nodeId חדש נקלט, השדות (Status/תחום/ממתין) מועתקים מהישן, נרשם קשר ישן←חדש, והפריט הישן לא מוסר מהלוח (התנהגותו לא אומתה; ראו "לאימות").
- **הסרה ידנית מהלוח** (`projects_v2_item.deleted`): מצבה ל-30 יום, לא מוסיפים שוב.
- **כתיבה בלי כניסה אחת:** op = הוספה + שדה לכל ערך; כל צעד נשמר (`stepsDone`), קריסה ממשיכה מהצעד הבא. שגיאה קבועה ← dead letter; זמנית ← backoff עם jitter עד 6 ניסיונות; 429/secondary ← מפסק 15 דקות; 10 כשלונות רצופים ← מפסק.
- **פרטיות:** הרשומות והיומן לא מכילים כותרות, גופים או טקסט תוויות. היומן עובר `redact` (טוקנים, חתימות, מפתחות).
- **מצב:** הכל באחסון (מסירות, תיבה, תור, סמנים, מכסה, מפסק). אין תלות בזיכרון תהליך.

## הרכבה בפריסה (אחרי אישור owner)

1. route אחד: `export async function POST(req){ const raw = Buffer.from(await req.arrayBuffer()); const r = await service.receiveWebhook({ headers: req.headers, rawBody: raw }); return Response.json(r.body, { status: r.status }) }`.
2. תהליך/קרון: `processInbox` כל דקה, `reconcile({mode:'incremental'})` כל 15 דקות, `'hourly'` כל שעה, `'nightly'` פעם ביום, `drain` ברצף.
3. `getRegistry` = `buildRegistry(cfg, live)` מ-GraphQL חי (קריאה); `registry.problems` לא ריק = אין כתיבה.
4. לפחות שבוע dry-run (`would_write` ביומן, השוואה מול `scripts/ingest-dry-run.mjs`) לפני `OTZ_INGEST_DRY_RUN=false`; אחר כך הפעלה מדורגת (6 מאגרים, 14, כולם) עם `OTZ_INGEST_REPOS_ALLOW`.

## לאימות לפני הפעלה (לא אומת בלי כתיבה)

- התנהגות הפריט הישן בלוח אחרי העברת issue (מאגר ניסוי).
- האפשרות "לא ידוע" בשדה `מקור` אינה קיימת (3 אפשרויות); בלעדיה הצעד מדולג ומתועד.
- אפשרויות Status ל-PR (בעבודה, בסקירה, מוזג, נסגר) קיימות רק בלוח ה-PRs. בלוח יחיד הצעד מדולג.
- `pull_request_review`, `check_suite`, `workflow_run` (CI/סקירה/התנגשויות) מטופלים ב-reconcile בשלב הבא: השדות האלה אינם נכתבים בגרסה הזו (ראו `enrichment` ב-`planItem`).
