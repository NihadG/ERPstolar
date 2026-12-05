// ════════════════════════════════════════════════════════════════════
// GET /api/analytics/raw → AnalyticsRaw (gzip)
//
// Podaci za Analitiku (Proizvodnja → Profiti). Ranije ih je preglednik vukao sam:
// ~13.000 CIJELIH dokumenata (sve dnevnice, šihtarica, stavke naloga i ponuda) kroz
// Firestore SDK, koji svaki dokument usput upisuje i u IndexedDB keš — to je bilo
// sporo. Ovdje Admin SDK čita samo polja koja proračun koristi (lib/analyticsRaw.ts),
// izbacuje ono što nijedan proračun ne gleda i vraća jedan sažet gzip odgovor.
//
// Organizacija se uzima iz tokena (requireStaff), nikad iz zahtjeva. Ništa se ne računa
// ovdje: formula ostaje u lib/projectFinance.ts i radi u pregledniku, kao i do sada.
// ════════════════════════════════════════════════════════════════════

import { gzipSync } from 'node:zlib';
import { errorResponse, requireStaff } from '@/lib/server/requireUser';
import { adminDb } from '@/lib/server/firebaseAdmin';
import { COLLECTIONS } from '@/lib/services/shared/collections';
import {
    ANALYTICS_FIELDS, ACCEPTED_OFFER_STATUS, assembleAnalyticsRaw,
    type RawOfferExtra, type RawOfferProduct,
} from '@/lib/analyticsRaw';
import type { FinItem, FinLog, FinOffer, FinWorkOrder } from '@/lib/projectFinance';
import type { AAttendance } from '@/lib/analytics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(req: Request) {
    try {
        const { orgId } = await requireStaff(req);
        const db = adminDb();
        const t0 = Date.now();

        const read = async <T>(collection: string, select: readonly string[], status?: string): Promise<T[]> => {
            let q = db.collection(collection).where('Organization_ID', '==', orgId);
            if (status) q = q.where('Status', '==', status);
            const snap = await q.select(...select).get();
            return snap.docs.map(d => d.data() as T);
        };

        const [workOrders, items, logs, offers, offerProducts, offerExtras, attendance] = await Promise.all([
            read<FinWorkOrder>(COLLECTIONS.WORK_ORDERS, ANALYTICS_FIELDS.workOrders),
            read<FinItem>(COLLECTIONS.WORK_ORDER_ITEMS, ANALYTICS_FIELDS.items),
            read<FinLog>(COLLECTIONS.WORK_LOGS, ANALYTICS_FIELDS.logs),
            read<FinOffer>(COLLECTIONS.OFFERS, ANALYTICS_FIELDS.offers, ACCEPTED_OFFER_STATUS),
            read<RawOfferProduct>(COLLECTIONS.OFFER_PRODUCTS, ANALYTICS_FIELDS.offerProducts),
            read<RawOfferExtra>(COLLECTIONS.OFFER_EXTRAS, ANALYTICS_FIELDS.offerExtras),
            read<AAttendance>(COLLECTIONS.WORKER_ATTENDANCE, ANALYTICS_FIELDS.attendance),
        ]);
        const t1 = Date.now();

        const raw = assembleAnalyticsRaw({ workOrders, items, logs, offers, offerProducts, offerExtras, attendance });
        // Sami sažimamo: sirovi JSON raste s brojem dnevnica, a odgovor funkcije na
        // Vercelu ima granicu od 4,5 MB. Preglednik gzip raspakuje sam.
        const body = gzipSync(JSON.stringify(raw));
        const t2 = Date.now();

        return new Response(new Uint8Array(body), {
            headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Encoding': 'gzip',
                'Cache-Control': 'private, no-store',
                'Server-Timing': `firestore;dur=${t1 - t0}, pack;dur=${t2 - t1}`,
            },
        });
    } catch (e) {
        return errorResponse(e);
    }
}
