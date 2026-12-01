/**
 * @jest-environment node
 */
// Jutarnja poruka (01.12.2026): umjesto velikog pregleda u 07:00 i termina 10:30 / 14:30
// stiže jedna kratka poruka s dugmadima, a sadržaj tek na dodir. Sve slaže ERP, bez modela.
// Imena i adrese su izmišljeni.

jest.mock('@/lib/server/firebaseAdmin', () => require('@/lib/testing/fakeFirestore').firebaseAdminMock);

const mockSent: { method: string; args: any[] }[] = [];
jest.mock('@/lib/telegram/api', () => {
    const rec = (method: string) => async (...args: any[]) => { mockSent.push({ method, args }); return { message_id: mockSent.length }; };
    return {
        sendMessage: rec('sendMessage'),
        editMessageText: rec('editMessageText'),
        answerCallbackQuery: rec('answerCallbackQuery'),
        sendTyping: rec('sendTyping'),
        sendDocument: rec('sendDocument'),
        tg: rec('tg'),
        downloadFile: async () => ({ buffer: Buffer.alloc(10), path: 'x' }),
    };
});
jest.mock('@/lib/assistant/brain', () => ({ runAssistant: jest.fn(), runPendingAction: jest.fn() }));

import { fakeStore as store } from '@/lib/testing/fakeFirestore';
import { MORNING_TEXT, NO_TASKS, morningMessage, ordersOverview, tasksAndNotes } from '@/lib/assistant/morningText';
import { sendMorningMessages } from '@/lib/assistant/morning';
import { handleTelegramUpdate } from '@/lib/assistant/telegramHandler';
import { toZoned } from '@/lib/assistant/datetime';
import { GET as tick } from '@/app/api/assistant/tick/route';
import { unansweredList } from '@/lib/email/followUp';
import type { SoonGate } from '@/lib/assistant/materialText';
import type { MailInboxItem, Order } from '@/lib/types';

const TZ = 'Europe/Sarajevo';
const ORG = 'org1';
const UID = 'u1';
const TG = 4242;
/** Utorak 01.12.2026, 07:05 po Sarajevu (CET = UTC+1). */
const MORNING = new Date('2026-12-01T06:05:00Z');

const sends = () => mockSent.filter(s => s.method === 'sendMessage');
const labels = (buttons: { text: string }[][]) => buttons.flat().map(b => b.text);

// ─── Tekst i dugmad (čisto) ───────────────────────────────────────────

describe('jutarnja poruka: tekst i dugmad', () => {
    it('kratka poruka i tri dugmeta, bez brojeva i bez sadržaja', () => {
        const m = morningMessage();
        expect(m.text).toBe('Dobro jutro ☀️ Šta želiš pogledati?');
        expect(m.buttons).toEqual([
            [{ text: '📋 Zadaci i napomene', data: 'jp:z' }],
            [{ text: '✉️ Neodgovoreni mailovi', data: 'jp:m' }],
            [{ text: '🧾 Narudžbe', data: 'jp:n' }],
        ]);
    });

    it.each([
        [1, '👷 Fali upis rada · 1 dan'],
        [3, '👷 Fali upis rada · 3 dana'],
        [7, '👷 Fali upis rada · 7 dana'],
    ])('rupe u upisu rada (%i) → četvrto dugme „%s"', (days, label) => {
        const m = morningMessage(days);
        expect(m.buttons).toHaveLength(4);
        expect(m.buttons[3]).toEqual([{ text: label, data: 'jp:r' }]);
    });

    it('zadaci i napomene: isto što /danas i /otvoreno; bez zadataka to kaže; predugo → dvije poruke', () => {
        expect(tasksAndNotes('📅 Danas (1):\n• Nazvati tapetara', '📒 Otvoreno (1):'))
            .toEqual(['📅 Danas (1):\n• Nazvati tapetara\n\n📒 Otvoreno (1):']);
        expect(tasksAndNotes(null, '📒 Otvoreno (1):')).toEqual([`${NO_TASKS}\n\n📒 Otvoreno (1):`]);
        const long = `📒 Otvoreno (200):\n${'• 1 kom Ogledalo — fali\n'.repeat(200)}`;
        expect(tasksAndNotes('📅 Danas (1):\n• X', long)).toEqual(['📅 Danas (1):\n• X', long]);
    });
});

// ─── Narudžbe (čisto) ─────────────────────────────────────────────────

const order = (o: Partial<Order>): Order => ({
    Order_ID: o.Order_Number || 'o', Organization_ID: ORG, Supplier_ID: 's', Supplier_Name: 'Okovi Demo', Order_Number: 'N-1',
    Order_Date: '2026-11-20T08:00:00Z', Status: 'Poslano', Expected_Delivery: '', Total_Amount: 0, ...o,
} as Order);

describe('🧾 Narudžbe', () => {
    const TODAY = '2026-12-01';

    it('naručeno a nije stiglo: kasne prve (po roku), pa najstarije; nacrti posebno; primljene ne', () => {
        const text = ordersOverview([
            order({ Order_Number: 'N-43', Supplier_Name: 'Ploče Demo', Name: 'Recepcija Primjer', Sent_At: '2026-11-27T09:00:00Z', Expected_Delivery: '2026-12-05' }),
            order({ Order_Number: 'N-41', Supplier_Name: 'Okovi Demo', Name: 'Kuhinja Primjer', Sent_At: '2026-11-18T09:00:00Z', Expected_Delivery: '2026-11-25' }),
            order({ Order_Number: 'N-40', Supplier_Name: 'Staklo Demo', Quick: true, Quick_Target: { Kind: 'stock', Name: 'zaliha' }, Sent_At: '2026-11-10T09:00:00Z' }),
            order({ Order_Number: 'N-39', Supplier_Name: 'Lak Demo', Sent_At: '2026-11-02T00:00:00Z', Sent_At_Assumed: true }),
            order({ Order_Number: 'N-44', Supplier_Name: 'Kant Demo', Name: 'Ormar Primjer', Status: 'Nacrt' }),
            order({ Order_Number: 'N-30', Status: 'Primljeno' }),
        ], [], TODAY);
        expect(text).toBe([
            '🚚 Naručeno, nije stiglo (4):',
            '• Okovi Demo · N-41 — Kuhinja Primjer · kasni, rok 25.11.',
            '• Lak Demo · N-39',
            '• Staklo Demo · N-40 — zaliha · naručeno 10.11.',
            '• Ploče Demo · N-43 — Recepcija Primjer · naručeno 27.11.',
            '',
            '📝 Nacrti, nisu poslani (1):',
            '• Kant Demo · N-44 — Ormar Primjer',
        ].join('\n'));
    });

    it('faze na redu: materijal koji nije u radioni, sa znakom stanja i legendom samo za ono što ima', () => {
        const soon: SoonGate[] = [
            { label: 'Recepcija Primjer (Poz 1, 2)', process: 'Krojenje iverala', rows: [
                { name: 'Iveral / U960 16', state: 'missing' }, { name: 'Iveral / F433 Laneno', state: 'ordered' },
            ] },
            { label: 'Recepcija Primjer (Poz 1, 2)', process: 'Kantiranje iverala', rows: [
                { name: 'KT 1', state: 'missing' }, { name: 'KT 2', state: 'missing' }, { name: 'KT 3', state: 'missing' },
                { name: 'KT 4', state: 'missing' }, { name: 'KT 5', state: 'missing' }, { name: 'KT 6', state: 'missing' },
            ] },
        ];
        expect(ordersOverview([], soon, TODAY)).toBe([
            '📦 Faze na redu (✖ nije naručeno · 🚚 čeka):',
            '• Recepcija Primjer (Poz 1, 2) · krojenje iverala: ✖ Iveral / U960 16, 🚚 Iveral / F433 Laneno',
            '• Recepcija Primjer (Poz 1, 2) · kantiranje iverala: ✖ KT 1, ✖ KT 2, ✖ KT 3, ✖ KT 4 +2',
        ].join('\n'));
    });

    it('dugačak spisak se reže uz „… i još"; ništa → jedna rečenica', () => {
        const many = Array.from({ length: 12 }, (_, i) => order({ Order_Number: `N-${10 + i}`, Sent_At: `2026-11-${String(10 + i).padStart(2, '0')}T08:00:00Z` }));
        const text = ordersOverview(many, [], TODAY);
        expect(text.split('\n')).toHaveLength(1 + 10 + 1);
        expect(text).toMatch(/… i još 2$/);
        expect(ordersOverview([order({ Status: 'Primljeno' })], [], TODAY))
            .toBe('🧾 Nijedna narudžba ne čeka isporuku i ništa ne fali za faze na redu.');
    });
});

// ─── Neodgovoreni mailovi (čisto) ─────────────────────────────────────

const mail = (id: string, extra: Partial<MailInboxItem>): MailInboxItem => ({
    Item_ID: `${UID}_${id}`, Organization_ID: ORG, Owner_UID: UID, Message_ID: id, Thread_ID: `t${id}`, From: 'ana@primjer.example',
    From_Name: 'Ana Primjer', Subject: 'Upit za ponudu', Snippet: 'Možete li poslati ponudu?', Received_At: '2026-11-28T08:00:00.000Z',
    Kind: 'contact', Order_IDs: [], State: 'new', Created_At: '', ...extra,
});

describe('✉️ Neodgovoreni mailovi', () => {
    const now = new Date('2026-12-01T08:00:00Z');

    it('samo mailovi koji čekaju odgovor, najstariji prvi; dugmad „odgovorio sam" po dva u redu; ostalo otvoreno kao broj', () => {
        const l = unansweredList([
            mail('a', { Follow: 'reply' }),
            mail('b', { Follow: 'reply', From_Name: 'Firma Primjer', Subject: 'Predračun 12/26', Received_At: '2026-11-30T08:00:00.000Z' }),
            mail('c', { Follow: 'reply', Received_At: '2026-11-25T08:00:00.000Z', Done_At: '2026-11-26T08:00:00.000Z', Done_How: 'replied' }),
            mail('d', { Follow: 'reply', Received_At: '2026-11-29T08:00:00.000Z', Subject: 'Termin montaže' }),
            mail('e', { Follow: 'pickup' }),
            mail('f', { Follow: 'task' }), mail('g', { Follow: 'task' }),
            mail('h', {}),
        ], now);
        expect(l.text).toBe([
            '↩️ Čeka tvoj odgovor (3):',
            '1. Ana Primjer: „Upit za ponudu" — prije 3 dana',
            '2. Ana Primjer: „Termin montaže" — prije 2 dana',
            '3. Firma Primjer: „Predračun 12/26" — jučer',
            'Ostalo otvoreno u pošti: 1 za preuzimanje, 2 s gradilišta — /posta',
        ].join('\n'));
        expect(l.buttons).toEqual([
            [{ text: '✅ 1. odgovorio sam', data: 'mf:a:d' }, { text: '✅ 2. odgovorio sam', data: 'mf:d:d' }],
            [{ text: '✅ 3. odgovorio sam', data: 'mf:b:d' }],
        ]);
    });

    it('ništa ne čeka odgovor → jedna rečenica, bez dugmadi', () => {
        expect(unansweredList([mail('a', { Follow: 'reply', Done_At: 'x' })], now)).toEqual({ text: '📭 Nijedan mail ne čeka tvoj odgovor.', buttons: [] });
    });
});

// ─── Slanje iz sata i dugme u Telegramu (memorijska baza) ─────────────

const link = { telegramUserId: TG, chatId: TG, uid: UID, orgId: ORG, telegramName: 'N', linkedAt: '' };

beforeEach(() => {
    store.clear();
    mockSent.length = 0;
    process.env.ASSISTANT_TIMEZONE = TZ;
    store.set(`assistant_links/${TG}`, { ...link });
});

describe('slanje u 07:00', () => {
    const task = () => store.set('tasks/t1', { Task_ID: 't1', Organization_ID: ORG, Title: 'Nazvati tapetara', Status: 'pending', Due_Date: '2026-12-01' });

    it('jedna kratka poruka s dugmadima — bez zadataka, materijala i pošte u tekstu; jednom dnevno', async () => {
        task();
        expect(await sendMorningMessages(MORNING, TZ)).toBe(1);
        const [chat, text, buttons] = sends()[0].args;
        expect(chat).toBe(TG);
        expect(text).toBe(MORNING_TEXT);
        expect(labels(buttons)).toEqual(['📋 Zadaci i napomene', '✉️ Neodgovoreni mailovi', '🧾 Narudžbe']);
        expect(store.get(`assistant_sessions/${TG}`)!.history.at(-1).text).toBe(`[Poslao sam sam — jutarnji pregled]\n${MORNING_TEXT}`);
        expect(await sendMorningMessages(new Date('2026-12-01T07:30:00Z'), TZ)).toBe(0);
        expect(sends()).toHaveLength(1);
    });

    it('prije 07:00 i poslije 11:00 ništa', async () => {
        task();
        expect(await sendMorningMessages(new Date('2026-12-01T05:59:00Z'), TZ)).toBe(0);
        expect(await sendMorningMessages(new Date('2026-12-01T10:00:00Z'), TZ)).toBe(0);
        expect(sends()).toHaveLength(0);
    });

    it('iza dugmadi nema ničega → poruka se ne šalje', async () => {
        expect(await sendMorningMessages(MORNING, TZ)).toBe(0);
        expect(sends()).toHaveLength(0);
    });

    it('radnik prisutan po šihtarici, a bez upisa rada → četvrto dugme', async () => {
        store.set('workers/w1', { Worker_ID: 'w1', Organization_ID: ORG, Name: 'Radnik Primjer', Daily_Rate: 100, Status: 'Aktivan' });
        store.set('worker_attendance/w1-2026-11-30', { Organization_ID: ORG, Worker_ID: 'w1', Date: '2026-11-30', Status: 'Prisutan' });
        expect(await sendMorningMessages(MORNING, TZ)).toBe(1);
        expect(labels(sends()[0].args[2]).at(-1)).toBe('👷 Fali upis rada · 1 dan');
    });
});

describe('dugme jutarnje poruke u Telegramu', () => {
    let updateId = 500;
    const tap = (data: string) => handleTelegramUpdate({
        update_id: ++updateId,
        callback_query: { id: `cb${updateId}`, from: { id: TG, first_name: 'N' }, data, message: { message_id: 7, date: 1, chat: { id: TG, type: 'private' }, text: MORNING_TEXT } },
    } as any);

    it('📋 → zadaci danas + bilježnica kao nova poruka; jutarnja poruka se ne mijenja', async () => {
        store.set('tasks/t1', { Task_ID: 't1', Organization_ID: ORG, Title: 'Nazvati tapetara', Status: 'pending', Due_Date: toZoned(new Date(), TZ).date });
        store.set('memory_items/m1', { Item_ID: 'm1', Organization_ID: ORG, Owner_UID: UID, Title: 'Ogledalo', Quantity: 2, Unit: 'kom', Location: 'Stan A1', State: 'open', State_Label: 'fali', Created_At: '2026-11-01' });
        await tap('jp:z');
        expect(mockSent.some(s => s.method === 'editMessageText')).toBe(false);
        expect(sends()).toHaveLength(1);
        const text = sends()[0].args[1] as string;
        expect(text).toMatch(/^📅 Danas \(1\):\n• Nazvati tapetara/);
        expect(text).toMatch(/📒 Otvoreno \(1\):\n\n📍 Stan A1\n• 2 kom Ogledalo — fali$/);
        expect(store.get(`assistant_sessions/${TG}`)!.history.at(-1).text).toMatch(/^\[Poslao sam sam — jutarnji pregled · zadaci i napomene\]/);
    });

    it('✉️ → mailovi koji čekaju odgovor, s dugmetom koje ih zatvara', async () => {
        store.set(`mail_inbox/${UID}_a`, mail('a', { Follow: 'reply' }));
        await tap('jp:m');
        expect(sends()[0].args[1]).toMatch(/^↩️ Čeka tvoj odgovor \(1\):\n1\. Ana Primjer: „Upit za ponudu"/);
        expect(sends()[0].args[2]).toEqual([[{ text: '✅ 1. odgovorio sam', data: 'mf:a:d' }]]);
    });

    it('🧾 → poslane narudžbe koje nisu stigle', async () => {
        store.set('orders/o1', order({ Order_ID: 'o1', Order_Number: 'N-41', Name: 'Kuhinja Primjer', Sent_At: '2026-11-18T09:00:00Z', Expected_Delivery: '2099-01-01' }));
        await tap('jp:n');
        expect(sends()[0].args[1]).toBe('🚚 Naručeno, nije stiglo (1):\n• Okovi Demo · N-41 — Kuhinja Primjer · naručeno 18.11.');
    });

    it('👷 bez rupa → jedna rečenica; nepoznato dugme ne šalje ništa', async () => {
        await tap('jp:r');
        expect(sends()[0].args[1]).toBe('👷 Upis rada je potpun — nema dana bez upisa.');
        await tap('jp:x');
        expect(sends()).toHaveLength(1);
    });
});

describe('sat: termini 10:30 i 14:30 se više ne šalju', () => {
    afterEach(() => jest.useRealTimers());

    it.each([
        ['10:30', '2026-12-01T09:30:00Z'],
        ['14:30', '2026-12-01T13:30:00Z'],
        ['14:31', '2026-12-01T13:31:00Z'],
    ])('radni dan u %s: nijedna poruka termina, nijedan zapis termina', async (_label, at) => {
        process.env.CRON_SECRET = 'tajna-za-test';
        // Prije: u terminu je uvijek išla bar stavka „🧾 Narudžbe" — dobavljač i projekat su dovoljni.
        store.set('suppliers/s1', { Supplier_ID: 's1', Organization_ID: ORG, Name: 'Okovi Demo' });
        store.set('projects/p1', { Project_ID: 'p1', Organization_ID: ORG, Name: 'Kuhinja Primjer', Status: 'U proizvodnji' });
        jest.useFakeTimers({ now: new Date(at), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval'] });
        const res = await tick(new Request('http://x/api/assistant/tick', { headers: { authorization: 'Bearer tajna-za-test' } }));
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.slots).toBeUndefined();
        expect(sends().filter(s => /^🕥|Upis dana|još \d+ od \d+/.test(String(s.args[1])))).toHaveLength(0);
        expect(sends()).toHaveLength(0);
        expect(store.get(`assistant_links/${TG}`)!.slotDates).toBeUndefined();
    });
});
