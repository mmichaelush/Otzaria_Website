import { NextResponse } from 'next/server';
import { isIngestRouteEnabled } from '@/lib/ingest/flags';
import { getIngestRuntime } from '@/lib/ingest/serverDeps';

export const dynamic = 'force-dynamic';

// נקודת הקבלה של webhooks מה-GitHub App "Otzaria Project Sync". כבויה כברירת מחדל (404). האימות הוא חתימת HMAC על הגוף הגולמי,
// לא סשן, ולכן אין כאן NextAuth. חתימה לא תקינה נדחית 401 לפני כל גישה לאחסון (service.receiveWebhook).
export async function POST(request) {
  if (!isIngestRouteEnabled()) return new NextResponse(null, { status: 404 });
  try {
    const rawBody = Buffer.from(await request.arrayBuffer());
    const { service } = await getIngestRuntime();
    const r = await service.receiveWebhook({ headers: request.headers, rawBody });
    return NextResponse.json(r.body, { status: r.status, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[ingest-webhook] failed:', err?.code || err?.name);
    return NextResponse.json({ error: 'ingest_unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
