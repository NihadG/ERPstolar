// ════════════════════════════════════════════════════════════════════
// JUTARNJA PORUKA — tekst i dugmad (čisto, bez Firebase)
//
// U 07:00 stiže jedna kratka poruka samo s dugmadima. Sadržaj se otvara tek
// na dodir, kao nova poruka sa svježim stanjem; dugmad jutarnje ostaju.
//   jp:z  📋 Zadaci i napomene      (danas, kasni, bilježnica)
//   jp:m  ✉️ Neodgovoreni mailovi   (mail_inbox: čeka tvoj odgovor)
//   jp:n  🧾 Narudžbe               (naručeno a nije stiglo, faze na redu, nacrti)
//   jp:r  👷 Fali upis rada · N dana (samo kad ima rupa)
// Sve slaže ERP; model se ne poziva. Podaci i slanje: morning.ts.
// ════════════════════════════════════════════════════════════════════

import type { ButtonRows } from '@/lib/telegram/api';
import type { MaterialState } from '@/lib/materialGates';
import type { Order } from '@/lib/types';
import { STATE_ICON, type SoonGate } from './materialText';

export const MORNING_TEXT = 'Dobro jutro ☀️ Šta želiš pogledati?';

export type MorningView = 'z' | 'm' | 'n' | 'r';
/** Kako se pregled zove u istoriji razgovora („[Poslao sam sam — jutarnji pregled · …]"). */
export const MORNING_VIEWS: Record<MorningView, string> = {
    z: 'zadaci i napomene', m: 'neodgovoreni mailovi', n: 'narudžbe', r: 'upis rada',
};

export function isMorningView(v: string | undefined): v is MorningView {
    return !!v && Object.prototype.hasOwnProperty.call(MORNING_VIEWS, v);
}

export function morningMessage(gapDays = 0): { text: string; buttons: ButtonRows } {
    const buttons: ButtonRows = [
        [{ text: '📋 Zadaci i napomene', data: 'jp:z' }],
        [{ text: '✉️ Neodgovoreni mailovi', data: 'jp:m' }],
        [{ text: '🧾 Narudžbe', data: 'jp:n' }],
    ];
    if (gapDays > 0) buttons.push([{ text: `👷 Fali upis rada · ${gapDays} ${gapDays === 1 ? 'dan' : 'dana'}`, data: 'jp:r' }]);
    return { text: MORNING_TEXT, buttons };
}

/** Telegram prima do 4096 znakova; duži pregled ide u dvije poruke (zadaci, pa bilježnica). */
const MAX_MESSAGE = 3900;

export const NO_TASKS = '📅 Za danas nema zadataka, a ništa ne kasni.';

/** „📋 Zadaci i napomene": isto što /danas i /otvoreno, jedno ispod drugog. */
export function tasksAndNotes(digest: string | null, notebook: string): string[] {
    const tasks = digest || NO_TASKS;
    const both = `${tasks}\n\n${notebook}`;
    return both.length <= MAX_MESSAGE ? [both] : [tasks, notebook];
}

// ─── Narudžbe ─────────────────────────────────────────────────────────

const MAX_SENT = 10;
const MAX_GATES = 8;
const MAX_DRAFTS = 5;
const ROWS_PER_GATE = 4;

const LEGEND: Partial<Record<MaterialState, string>> = { missing: 'nije naručeno', ordered: 'čeka', partial: 'dio stigao' };

const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const more = (total: number, shown: number) => (total > shown ? [`… i još ${total - shown}`] : []);

type OrderLite = Pick<Order, 'Order_Number' | 'Supplier_Name' | 'Status' | 'Order_Date' | 'Expected_Delivery' | 'Sent_At' | 'Sent_At_Assumed' | 'Name' | 'Quick_Target'>;

function orderHead(o: OrderLite): string {
    const what = cut((o.Quick_Target?.Name || o.Name || '').trim(), 40);
    return `${[o.Supplier_Name || 'Dobavljač', o.Order_Number].filter(Boolean).join(' · ')}${what ? ` — ${what}` : ''}`;
}

/**
 * „🧾 Narudžbe": šta je naručeno a nije stiglo (kasne prve), materijal za faze na redu
 * koji nije u radioni (✖ nije naručeno = možda treba naručiti) i nacrti koji nisu poslani.
 */
export function ordersOverview(orders: OrderLite[], soon: SoonGate[], today: string): string {
    const late = (o: OrderLite) => !!o.Expected_Delivery && o.Expected_Delivery.slice(0, 10) < today;
    const sentAt = (o: OrderLite) => String(o.Sent_At || o.Order_Date || '');
    const sent = orders.filter(o => o.Status === 'Poslano').sort((a, b) =>
        Number(late(b)) - Number(late(a))
        || (late(a) ? a.Expected_Delivery.localeCompare(b.Expected_Delivery) : sentAt(a).localeCompare(sentAt(b))));
    const drafts = orders.filter(o => o.Status === 'Nacrt').sort((a, b) => String(b.Order_Date).localeCompare(String(a.Order_Date)));

    const sections: string[][] = [];
    if (sent.length) {
        sections.push([
            `🚚 Naručeno, nije stiglo (${sent.length}):`,
            ...sent.slice(0, MAX_SENT).map(o => {
                const when = late(o) ? `kasni, rok ${dm(o.Expected_Delivery)}` : !o.Sent_At_Assumed && sentAt(o) ? `naručeno ${dm(sentAt(o))}` : '';
                return `• ${orderHead(o)}${when ? ` · ${when}` : ''}`;
            }),
            ...more(sent.length, MAX_SENT),
        ]);
    }
    if (soon.length) {
        const used = new Set(soon.flatMap(g => g.rows.map(r => r.state)));
        const legend = (Object.keys(LEGEND) as MaterialState[]).filter(s => used.has(s)).map(s => `${STATE_ICON[s]} ${LEGEND[s]}`).join(' · ');
        sections.push([
            `📦 Faze na redu${legend ? ` (${legend})` : ''}:`,
            ...soon.slice(0, MAX_GATES).map(g => {
                const rows = g.rows.slice(0, ROWS_PER_GATE).map(r => `${STATE_ICON[r.state]} ${r.name}`).join(', ');
                return `• ${g.label} · ${g.process.toLowerCase()}: ${rows}${g.rows.length > ROWS_PER_GATE ? ` +${g.rows.length - ROWS_PER_GATE}` : ''}`;
            }),
            ...more(soon.length, MAX_GATES),
        ]);
    }
    if (drafts.length) {
        sections.push([
            `📝 Nacrti, nisu poslani (${drafts.length}):`,
            ...drafts.slice(0, MAX_DRAFTS).map(o => `• ${orderHead(o)}`),
            ...more(drafts.length, MAX_DRAFTS),
        ]);
    }
    return sections.length
        ? sections.map(s => s.join('\n')).join('\n\n')
        : '🧾 Nijedna narudžba ne čeka isporuku i ništa ne fali za faze na redu.';
}

export const NO_GAPS = '👷 Upis rada je potpun — nema dana bez upisa.';
