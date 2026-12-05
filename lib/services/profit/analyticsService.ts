/**
 * analyticsService.ts — dohvat podataka za Analitiku (Profiti → full-screen).
 *
 * Formula NE živi ovdje: finansije računa lib/projectFinance.ts (isti proračun kao kartica
 * projekta, pregled projekta i nalog), a lib/analytics.ts samo filtrira i sabira.
 *
 * Dohvat: server (/api/analytics/raw) čita samo potrebna polja Admin SDK-om i vraća
 * jedan sažet odgovor. Ako ruta nije dostupna (npr. server bez Admin ključa), isti
 * podaci se vuku direktno iz Firestorea kao ranije — sporije, ali radi.
 *
 * Keš za sesiju: zadnji dohvat ostaje u memoriji, pa ponovno otvaranje Analitike odmah
 * pokaže brojeve, a svježi podaci stižu u pozadini. Istovremeni zahtjevi (predučitavanje
 * na prelazak mišem + otvaranje) se spajaju u jedan.
 *
 * Proizvodi + živa sastavnica dolaze iz glavnog store-a (projects[].products[].materials) —
 * isti objekti koje vidi kartica projekta.
 */

import { COLLECTIONS } from '../shared/collections';
import { queryByOrg, where } from '../shared/firestoreClient';
import { apiGet } from '../../apiClient';
import {
    ACCEPTED_OFFER_STATUS, assembleAnalyticsRaw,
    type AnalyticsRaw, type RawOfferExtra, type RawOfferProduct,
} from '../../analyticsRaw';
import type { FinItem, FinLog, FinOffer, FinWorkOrder } from '../../projectFinance';
import {
    computeAnalytics as computeAnalyticsPure,
    type AnalyticsData, type AnalyticsScope, type AnalyticsInput, type AProject, type AWorker, type AAttendance,
} from '../../analytics';

export type { AnalyticsData, AnalyticsScope } from '../../analytics';
export type { AnalyticsRaw } from '../../analyticsRaw';
export interface AnalyticsOptions { from?: string; to?: string; scope?: AnalyticsScope }

const EMPTY_RAW: AnalyticsRaw = { workOrders: [], items: [], logs: [], offers: [], attendance: [] };

/** Rezervni put: cijeli dokumenti direktno iz Firestorea (kao prije serverske rute). */
async function getAnalyticsRawDirect(organizationId: string): Promise<AnalyticsRaw> {
    const [workOrders, items, logs, offers, offerProducts, offerExtras, attendance] = await Promise.all([
        queryByOrg<FinWorkOrder>(COLLECTIONS.WORK_ORDERS, organizationId),
        queryByOrg<FinItem>(COLLECTIONS.WORK_ORDER_ITEMS, organizationId),
        queryByOrg<FinLog>(COLLECTIONS.WORK_LOGS, organizationId),
        queryByOrg<FinOffer>(COLLECTIONS.OFFERS, organizationId, where('Status', '==', ACCEPTED_OFFER_STATUS)),
        queryByOrg<RawOfferProduct>(COLLECTIONS.OFFER_PRODUCTS, organizationId),
        queryByOrg<RawOfferExtra>(COLLECTIONS.OFFER_EXTRAS, organizationId),
        queryByOrg<AAttendance>(COLLECTIONS.WORKER_ATTENDANCE, organizationId),
    ]);
    return assembleAnalyticsRaw({ workOrders, items, logs, offers, offerProducts, offerExtras, attendance });
}

/** Jedan svjež dohvat (bez keša): server, a ako ne uspije — direktno iz Firestorea. */
export async function getAnalyticsRaw(organizationId: string): Promise<AnalyticsRaw> {
    if (!organizationId) return EMPTY_RAW;
    try {
        return await apiGet<AnalyticsRaw>('/api/analytics/raw');
    } catch (e) {
        console.warn('[analytics] serverski dohvat nije uspio, čitam direktno iz Firestorea', e);
        return getAnalyticsRawDirect(organizationId);
    }
}

// ── Keš za sesiju ───────────────────────────────────────────────────

/** Podaci mlađi od ovoga se ne dohvataju ponovo (predučitavanje → otvaranje). */
export const ANALYTICS_FRESH_MS = 15_000;

let cached: { orgId: string; raw: AnalyticsRaw; at: number; seq: number } | null = null;
let inflight: { orgId: string; promise: Promise<AnalyticsRaw> } | null = null;
let lastSeq = 0;

/** Zadnji dohvaćeni podaci firme (ili null) — za trenutni prikaz pri otvaranju. */
export function cachedAnalyticsRaw(organizationId: string | null | undefined): AnalyticsRaw | null {
    return organizationId && cached?.orgId === organizationId ? cached.raw : null;
}

/**
 * Dohvati (i zapamti) podatke.
 *  • `maxAgeMs` — vrati keš ako je mlađi od toga, bez upita.
 *  • zahtjev koji je već u toku se ne ponavlja — svi čekaju isti odgovor;
 *  • `force` (poslije upisa) — uvijek novi zahtjev, jer onaj u toku je možda krenuo prije upisa.
 * Odgovor starijeg zahtjeva nikad ne pregazi noviji (redni broj zahtjeva).
 */
export function loadAnalyticsRaw(organizationId: string, opts: { maxAgeMs?: number; force?: boolean } = {}): Promise<AnalyticsRaw> {
    if (!opts.force && cached?.orgId === organizationId && opts.maxAgeMs && Date.now() - cached.at < opts.maxAgeMs) {
        return Promise.resolve(cached.raw);
    }
    if (!opts.force && inflight?.orgId === organizationId) return inflight.promise;

    const seq = ++lastSeq;
    const promise = getAnalyticsRaw(organizationId)
        .then(raw => {
            if (cached?.orgId === organizationId && cached.seq > seq) return cached.raw;   // noviji je već stigao
            cached = { orgId: organizationId, raw, at: Date.now(), seq };
            return raw;
        })
        .finally(() => {
            if (inflight?.promise === promise) inflight = null;
        });
    inflight = { orgId: organizationId, promise };
    return promise;
}

/** Predučitavanje (npr. miš preko dugmeta „Profiti") — greška se ovdje guta, otvaranje je pokaže. */
export function prefetchAnalyticsRaw(organizationId: string | null | undefined): void {
    if (!organizationId) return;
    loadAnalyticsRaw(organizationId, { maxAgeMs: ANALYTICS_FRESH_MS }).catch(() => { /* otvaranje javlja grešku */ });
}

// ── Agregacija ──────────────────────────────────────────────────────

/** Ulaz za čistu agregaciju: sirovi podaci + projekti iz store-a (proizvodi sa živom sastavnicom). */
export function analyticsInput(raw: AnalyticsRaw, projects: AProject[], workers: AWorker[]): AnalyticsInput {
    return {
        projects,
        offers: raw.offers,
        workOrders: raw.workOrders,
        logs: raw.logs,
        attendance: raw.attendance,
        workers,
    };
}

/** Pogodnost (testovi/skripte): ulaz + agregacija u jednom koraku. */
export function computeAnalytics(
    raw: AnalyticsRaw,
    projects: AProject[],
    workers: AWorker[],
    opts: AnalyticsOptions = {},
): AnalyticsData {
    return computeAnalyticsPure(analyticsInput(raw, projects, workers), opts);
}
