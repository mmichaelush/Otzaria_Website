# לוח העבודה (Work Hub) — שכבת הנתונים

GitHub הוא מקור האמת; אין מסד משימות. נשמרות רק העדפות ממשק למשתמש (`prefs`). החוזה: `phase6/WORKITEM-CONTRACT.md`.
מודולים טהורים (בטוחים ללקוח): `labels, semver, versions, filters, repoPicker, prefs, request, model`. שרת בלבד: `fetch, cache, repos, prefsStore, queries, http`.

## API (HTTP)
- `GET /api/developers/work?kind=issues|prs&repos=a,b|*&state=open|closed|all&cursor=&refresh=1` → `{ kind, state, items, total, count, partial, reasons[{code,he,repos?}], fetchedAt, stale, hasMore, next, repos[{repo,ok,count,total,truncated,error?}] }`.
  `repos` ריק = המאגרים הפעילים; `*` = כל הנגישים. טעינה הדרגתית: כל עוד `hasMore` שלחו שוב עם `cursor=next` (אותם repos/state). הפריטים עלולים להכיל כפילות בין המשכים (סדר לפי עדכון) — לאחד לפי `key`/`nodeId`. כשל מלא = 429/502 עם אותה מעטפת. `total` = כמות GitHub (לא מה שנטען).
- `GET|PUT /api/developers/work/prefs` — `{ prefs:{favorites,repoGroups,savedViews,lastFilter}, rev }`; PUT גוף `{ prefs, baseRev? }`, 409 בהתנגשות. תמיד לפי ה-session.
- `GET /api/developers/work/mine?view=tasks|prs|repos|free[&repos=a,b (free בלבד)][&refresh=1]` → אותה מעטפת (`items,total,partial,reasons,fetchedAt,stale,repos,sources`) בתוספת: `me`, `needsIdentity` (בלי חשבון GitHub מקושר: 200 עם `needsIdentity:true` ו-`message`, בלי פנייה ל-GitHub); `tasks`/`prs`: `views[{id,label,count,filters}]` ו-`items[].mine={relations,waitingOnMe,inferred}`; `prs`/`repos`: `myRepos[{repo,basis,basisHe,inferred:true,signals,openIssues?,openPrs?}]`; `free`: `groups`, `counts`, `itemsByGroup`, `excluded`. חיפוש GitHub בהיקף הארגון (assignee / author / review-requested / no:assignee), לא רק לפי תוויות; תקרת 1,000 התוצאות → `search_cap`.
- `GET /api/developers/work/issue?repo=&number=&kind=issue|pr[&part=comments&cursor=][&refresh=1]` — פרטי משימה אחת לחלונית הפרטים: `item` (WorkItem טרי), `body` (Markdown בלי הערות HTML), `relations`, `linkedPrs`, `history` (אירועי GitHub), `ownLog` (תפיסות/שכפול/פיצול באתר), `actions{available,unavailable}` (availableActions לפי ההרשאה האמיתית), `expected` (הערך הנוכחי לכל פעולה, מאותן הגדרות `definitions*.current`), `repoMeta`, `transferTargets`, `viewer`, `writeMode{actionsEnabled,dryRun}`. `part=comments` — עמוד תגובות אחד (טעינה עצלה). מאגר נסתר = 404 זהה לשאינו קיים; הקישור לדיווח המקורי והאבחון (`report`, `item.reportLink`) ושליפת הדיווח — רק לתפקיד מפתח/מנהל (`hasAppReportsAccess` מה-DB); לצופה אחר גם הקישור שבגוף ה-issue מוסתר.
- כבוי (404) עם `DEVELOPER_HUB_ENABLED`; 401 בלי session; 503 בלי `GITHUB_DEVHUB_TOKEN`. כל התשובות `private, no-store`.

## מודולים
- `filters.js`: `defaultFilters/normalizeFilters`, `applyView(items,state,{viewerLogin})` → `{items,groups|null,total}`, `filterItems`, `sortItems`, `facetCounts(items,FACET_GETTERS.x)`, `parseFilters/serializeFilters(state,{omitRepos,viewerLogin})` (URL קומפקטי; `''` = ברירת מחדל), `makeSavedView/validateSavedView`. `NONE_VALUE` = "ללא", `ME` = `@me`.
- `repoPicker.js`: `buildPickerModel(visibleRepos,{selection,q,counts,favorites,groups,viewerLogin})`, בחירה: `selectAll/clearSelection/toggleRepo/selectByArea/selectByMaintainer/selectMine/selectFavorites/selectGroup`, `selectionFromRepos/selectionToRepos` (קישור ל-`filters.repos`: `[]` פעילים, `['*']` הכול).
- `versions.js`/`semver.js`: `extractVersion`, `resolveVersion`, `groupByVersion` (מוקדם קודם; "בלי גרסת יעד" אחרון), `compareItemVersions`. הסדרות נפרדות לפי מוצר (ברירת מחדל = מאגר); מיפוי מאושר ב-`src/data/workhub/milestone-versions.json` (ריק).
- `model.js`: `issueFromNode/prFromNode` (GraphQL), `fromIssueRow/fromPrRow` (שורות קיימות של האזור), `classifySource`.
- `cache.js`: `invalidateWorkCache(repo?)` — **לקרוא אחרי כל כתיבה מוצלחת ב-devhubActions** (מוחק מטמון בכל המחלקות ועוקף את מטמון github.js).
- `mine.js` (טהור): `mineRelations/waitingOnMe/annotateMine`, תצוגות `MY_TASK_VIEWS/MY_PR_VIEWS` (`applyMineView/viewIdsOf/mineViewDescriptors`), `applyClaims`, `inferMyRepos/relevantTeamLogins`. אחריות על מאגר היא **תמיד משוערת** (קטלוג `maintainersUnconfirmed` + פעילות: ≥3 סימנים ב-180 יום) ומסומנת `inferred:true`, "לפי פעילות, לא רשמי"; לא משנה הרשאות. "חבר צוות רלוונטי" = מתחזק משוער של מאגר שבאחריותי, שאינו אני.
- `freeTasks.js` (טהור): `classifyFreeTask(item,{starterKeys})` → `{free,group,label,hint,reasons,also}` או `{free:false,reason,he}`; `groupFreeTasks` (עם `counts` לפי `facetCounts`), `FREE_GROUPS`. קבוצה ראשית אחת לפי עדיפות: החלטה ← הבהרה ← חסום ← מורכב ← מתחילים ← מוכן ← לא סווג. assignee / תפיסה / PR שסוגר / "בעבודה" = לא פנוי.
- `mineFetch.js` (שרת): `fetchMine({view,github,access,org,identity,claims,...})`; מטמון לפי מחלקת הרשאה + id הצופה (אישי) או מחלקה בלבד (פנויות); `mineRequest.js`: ניתוח פרמטרים.
- `presets.js`: `HUB_TABS` (+ `source`/`mineView`), `subViewsOfTab(id)`.
- `details.js` (טהור, שרת): שאילתות GraphQL לפרטים ולתגובות, `bodyView/commentsView/historyView/relationsView/ownLogView/reportView`, `expectedValues`, `actionsView`, `buildDetails`. `detailsService.js`: `loadWorkDetails/loadWorkComments` (I/O מוזרק). `detailsLabels.js`: ניסוחי היסטוריה ושגיאות (נפרד מ-`labels.js` כדי לא להתנגש עם ענף הרשימות; אפשר לאחד).
- `labels.js`: כל תוויות העברית (enums, סיבות partial, מיון, קיבוץ). אין טקסט עברי של enum בתוך רכיבים.

## הבדלים מהחוזה (מכוונים)
- `effort`: ערך הארגון המקורי `Low|Medium|High` (לא S/M/L/XL). `priority`: `Urgent/High/Medium/Low` ← `P0..P3`.
- `blockedBy` = חוסמים פתוחים וגלויים בלבד. `reportLink` ו-`claim` תמיד `null` (נחברים בשלב אחר).
- שדות נוספים: `waitingField` (שדה "ממתין" בלוח), `waitingBasis`, `areaSource`, `readyToMerge`, `projectItemId`, `incomplete[]` (רשימות שנקטעו), `closingIssues`, `linkedPrs[].closes`.
- `blockedBy` = חוסמים פתוחים וגלויים בלבד. `reportLink` ו-`claim` תמיד `null` ברשימה; בחלונית הפרטים (`/work/issue`) הם מחושבים לפי הרשאת הצופה.
- שדות נוספים: `waitingBasis`, `areaSource`, `readyToMerge`, `projectItemId`, `incomplete[]` (רשימות שנקטעו), `closingIssues`, `linkedPrs[].closes`.
- הפניות (הורה/חוסם/PR מקושר) למאגר שהצופה לא רואה נשמטות מהשורה.

## בדיקות
`node --test src/lib/workhub/*.test.mjs` (כולל `prefs.int.test.mjs` ו-`mine.int.test.mjs` מול mongodb-memory-server; זהות ↔ #324 מקצה לקצה ב-`src/lib/devhub/identity.wired.int.test.mjs`) ו-`npx vitest run src/app/api/developers/work`.
