// ════════════════════════════════════════════════════════════════════
// JUTARNJA PORUKA — slanje (sat, 07–11 h, jednom dnevno) i pregledi na dodir
//
// Umjesto velikog jutarnjeg pregleda i termina 10:30 / 14:30 (ukinuti
// 01.12.2026, „previše poruka"): jedna kratka poruka s dugmadima, a sadržaj
// tek kad ga korisnik otvori. Pregledi su postojeći: /danas + /otvoreno,
// praćenje pošte, kapije materijala i rupe u upisu rada. Bez modela.
// Tekst i dugmad: morningText.ts · jest: lib/__tests__/morningMessage.test.ts
// ════════════════════════════════════════════════════════════════════

import { sendMessage, type ButtonRows } from '@/lib/telegram/api';
import { listOrders } from '@/lib/server/orderWrites';
import { unansweredCount, unansweredMailFor } from '@/lib/server/mailFollow';
import { toZoned } from './datetime';
import { buildOpenMemory, buildTodayDigest } from './digest';
import { gapsForDigest } from './dayProposals';
import { soonMaterial } from './materialAlerts';
import { NO_GAPS, morningMessage, ordersOverview, tasksAndNotes, type MorningView } from './morningText';
import { listLinks, listMemory, noteBotMessage, setDigestDate, type AssistantLink } from './store';

/** Od 07:00, ali ne poslije 11:00 (jutarnja poruka u podne nema smisla). */
const FROM_HOUR = 7;
const UNTIL_HOUR = 11;

export interface MorningReply { text: string; buttons?: ButtonRows }

async function openOrders(orgId: string) {
    return (await listOrders(orgId)).filter(o => o.Status === 'Poslano' || o.Status === 'Nacrt');
}

/** Pregled iza dugmeta, sa stanjem u času dodira. Jedna ili dvije poruke (dug pregled). */
export async function morningView(link: AssistantLink, view: MorningView, now: Date, tz: string): Promise<MorningReply[]> {
    const today = toZoned(now, tz).date;
    switch (view) {
        case 'z': {
            const [digest, notebook] = await Promise.all([buildTodayDigest(link.orgId, now, tz), buildOpenMemory(link.orgId, link.uid)]);
            return tasksAndNotes(digest, notebook).map(text => ({ text }));
        }
        case 'm': {
            const list = await unansweredMailFor(link.uid, link.orgId, now);
            return [{ text: list.text, ...(list.buttons.length ? { buttons: list.buttons } : {}) }];
        }
        case 'n': {
            const [orders, soon] = await Promise.all([openOrders(link.orgId), soonMaterial(link.orgId)]);
            return [{ text: ordersOverview(orders, soon, today) }];
        }
        case 'r': {
            const gaps = await gapsForDigest(link.orgId, today);
            return [gaps ? { text: gaps.text, buttons: gaps.buttons } : { text: NO_GAPS }];
        }
    }
}

/** Ima li išta iza dugmadi — redom od najjeftinijeg upita; kapije materijala tek na kraju. */
async function hasContent(link: AssistantLink, now: Date, tz: string): Promise<boolean> {
    if (await buildTodayDigest(link.orgId, now, tz)) return true;
    if ((await listMemory(link.orgId, link.uid)).length) return true;
    if (await unansweredCount(link.uid, link.orgId)) return true;
    if ((await openOrders(link.orgId)).length) return true;
    return (await soonMaterial(link.orgId)).length > 0;
}

/**
 * Jutarnja poruka: jednom dnevno, od 07:00 do 11:00, svakom povezanom korisniku.
 * Ne šalje se kad iza dugmadi nema ničega. Rupe u upisu rada daju četvrto dugme.
 */
export async function sendMorningMessages(now: Date, tz: string): Promise<number> {
    const local = toZoned(now, tz);
    if (local.hour < FROM_HOUR || local.hour >= UNTIL_HOUR) return 0;

    let sent = 0;
    for (const link of await listLinks()) {
        if (link.digestDate === local.date) continue;
        // Datum se upisuje i kad nema šta poslati — da se ne provjerava svake minute.
        await setDigestDate(link.telegramUserId, local.date);
        try {
            // Greška u rupama ne smije ugasiti poruku — tad samo nema četvrtog dugmeta.
            const gaps = await gapsForDigest(link.orgId, local.date)
                .catch(e => { console.error('[jutro] rupe nisu izračunate:', e); return null; });
            if (!gaps && !(await hasContent(link, now, tz))) continue;
            const msg = morningMessage(gaps?.days || 0);
            await sendMessage(link.chatId, msg.text, msg.buttons);
            await noteBotMessage(link.chatId, 'jutarnji pregled', msg.text, now);
            sent++;
        } catch (e) {
            console.error('[jutro] jutarnja poruka nije poslana:', e);
        }
    }
    return sent;
}
