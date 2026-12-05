// Analitika sa servera čita samo polja iz ANALYTICS_FIELDS i izbacuje ono što nijedan
// proračun ne gleda. Ovi testovi drže glavnu tvrdnju: brojevi su ISTI kao kad se
// vuku cijeli dokumenti (stari put u pregledniku).

import { ANALYTICS_FIELDS, assembleAnalyticsRaw, type AnalyticsRawParts } from '../analyticsRaw';
import { computeAnalytics, type AnalyticsInput } from '../analytics';

type Doc = Record<string, unknown>;
const pick = (doc: Doc, fields: readonly string[]): Doc => {
    const out: Doc = {};
    for (const f of fields) if (f in doc) out[f] = doc[f];
    return out;
};
const ORG = { Organization_ID: 'org-demo', Created_At: '2026-01-01T00:00:00Z', Notes: 'nebitno za analitiku' };

// ── „Baza": cijeli dokumenti, s poljima koja analitika ne čita ─────────────
const db = {
    projects: [
        { Project_ID: 'P1', Name: 'Kuća Primjer', Client_Name: 'Klijent Jedan', Status: 'U proizvodnji', products: [
            { Product_ID: 'A', Project_ID: 'P1', Name: 'Ormar', Quantity: 2, Status: 'Spremno', materials: [{ Total_Price: 150 }] },
            { Product_ID: 'B', Project_ID: 'P1', Name: 'Komoda', Quantity: 1, Status: 'Sklapanje', materials: [{ Total_Price: 90 }] },
            { Product_ID: 'C', Project_ID: 'P1', Name: 'Polica', Quantity: 1, Status: 'Na čekanju', materials: [] },
        ] },
        { Project_ID: 'P2', Name: 'Stan Primjer', Client_Name: 'Klijent Dva', Status: 'Završeno', products: [
            { Product_ID: 'D', Project_ID: 'P2', Name: 'Garderoba', Quantity: 1, Status: 'Instalirano', materials: [{ Total_Price: 400 }] },
        ] },
    ],
    work_orders: [
        { ...ORG, Work_Order_ID: 'W1', Work_Order_Number: '1', Name: '', Status: 'Završeno', Work_Order_Type: 'Proizvodnja', Started_At: '2026-09-01', Completed_At: '2026-09-20', Processes: ['Rezanje'] },
        { ...ORG, Work_Order_ID: 'W2', Work_Order_Number: '2', Status: 'U toku', Work_Order_Type: 'Proizvodnja', Started_At: '2026-10-01' },
        { ...ORG, Work_Order_ID: 'W3', Work_Order_Number: '3', Status: 'Završeno', Work_Order_Type: 'Montaža', Started_At: '2026-09-21' },
        { ...ORG, Work_Order_ID: 'W4', Work_Order_Number: '4', Status: 'Završeno', Work_Order_Type: 'Proizvodnja', Started_At: '2026-08-01', Completed_At: '2026-08-15' },
        { ...ORG, Work_Order_ID: 'Z', Work_Order_Number: 'Z1', Status: 'U toku', Work_Order_Type: 'Zadaci' },
    ],
    work_order_items: [
        { ...ORG, ID: 'a', Work_Order_ID: 'W1', Product_ID: 'A', Product_Name: 'Ormar', Project_ID: 'P1', Project_Name: 'Kuća Primjer', Quantity: 2, Status: 'Završeno', Completed_At: '2026-09-20T10:00:00Z', Product_Value: 2000, Material_Cost: 150, Processes: [{ Name: 'Rezanje', Status: 'Završeno' }] },
        { ...ORG, ID: 'b', Work_Order_ID: 'W2', Product_ID: 'B', Product_Name: 'Komoda', Project_ID: 'P1', Quantity: 1, Status: 'U toku', Started_At: '2026-10-01', Planned_Labor_Cost: 300 },
        { ...ORG, ID: 'am', Work_Order_ID: 'W3', Product_ID: 'A', Product_Name: 'Ormar', Project_ID: 'P1', Quantity: 2, Status: 'Završeno' },
        { ...ORG, ID: 'd', Work_Order_ID: 'W4', Product_ID: 'D', Product_Name: 'Garderoba', Project_ID: 'P2', Quantity: 1, Status: 'Završeno', Completed_At: '2026-08-15T09:00:00Z', Profit_Overrides: { Selling_Price: 1300, Notes: 'Završni račun 7' } },
        { ...ORG, ID: 'z', Work_Order_ID: 'Z', Item_Type: 'custom', Product_ID: 'custom-1', Project_ID: '', Quantity: 1, Product_Value: 100, Other_Costs: 20, Status: 'U toku' },
        { ...ORG, ID: 'zp', Work_Order_ID: 'Z', Item_Type: 'custom', Product_ID: 'custom-2', Project_ID: 'P1', Quantity: 1, Product_Value: 250, Material_Cost: 40, Status: 'Završeno', Completed_At: '2026-09-05' },
        // Stavka čiji nalog više ne postoji — ostaje u `items` (kalendar je koristi).
        { ...ORG, ID: 'siroce', Work_Order_ID: 'NEMA', Product_ID: 'B', Product_Name: 'Komoda', Project_ID: 'P1', Quantity: 1, Status: 'U toku' },
    ],
    work_logs: [
        { ...ORG, WorkLog_ID: 'l1', Work_Order_ID: 'W1', Work_Order_Item_ID: 'a', Product_ID: 'A', Worker_ID: 'R1', Worker_Name: 'Radnik Prvi', Daily_Rate: 120, Original_Daily_Rate: 120, Day_Fraction: 1, Hours_Worked: 8, Date: '2026-09-10' },
        { ...ORG, WorkLog_ID: 'l2', Work_Order_ID: 'W1', Work_Order_Item_ID: 'a', Product_ID: 'A', Worker_ID: 'R2', Worker_Name: 'Radnik Drugi', Daily_Rate: 50, Day_Fraction: 0.5, Date: '2026-09-11T00:00:00Z' },
        { ...ORG, WorkLog_ID: 'l3', Work_Order_ID: 'W2', Work_Order_Item_ID: 'b', Product_ID: 'B', Worker_ID: 'R1', Worker_Name: 'Radnik Prvi', Daily_Rate: 120, Day_Fraction: 1, Date: '2026-10-02' },
        { ...ORG, WorkLog_ID: 'l4', Work_Order_ID: 'W3', Work_Order_Item_ID: 'am', Product_ID: 'A', Worker_ID: 'R2', Worker_Name: 'Radnik Drugi', Daily_Rate: 100, Day_Fraction: 1, Date: '2026-09-22' },
        { ...ORG, WorkLog_ID: 'l5', Work_Order_ID: 'W4', Work_Order_Item_ID: 'd', Product_ID: 'D', Worker_ID: 'R1', Worker_Name: 'Radnik Prvi', Daily_Rate: 120, Day_Fraction: 1, Date: '2026-08-10' },
        { ...ORG, WorkLog_ID: 'l6', Work_Order_ID: 'Z', Work_Order_Item_ID: 'z', Product_ID: 'custom-1', Worker_ID: 'R2', Worker_Name: 'Radnik Drugi', Daily_Rate: 100, Date: '2026-10-03' },
        { ...ORG, WorkLog_ID: 'l7', Work_Order_ID: 'Z', Work_Order_Item_ID: 'zp', Product_ID: 'custom-2', Worker_ID: 'R1', Worker_Name: 'Radnik Prvi', Daily_Rate: 60, Day_Fraction: 0.5, Date: '2026-09-04' },
        // Dnevnica na stavci koje više nema → proizvodu po Product_ID.
        { ...ORG, WorkLog_ID: 'l8', Work_Order_ID: 'W2', Work_Order_Item_ID: 'obrisana-stavka', Product_ID: 'B', Worker_ID: 'R2', Worker_Name: 'Radnik Drugi', Daily_Rate: 40, Day_Fraction: 0.5, Date: '2026-10-04' },
        // Obrisan nalog — nulirana, ne broji se nigdje.
        { ...ORG, WorkLog_ID: 'l9', Work_Order_ID: 'OBRISAN', Work_Order_Item_ID: 'x', Product_ID: 'A', Worker_ID: 'R1', Worker_Name: 'Radnik Prvi', Daily_Rate: 0, Day_Fraction: 0, Voided_Daily_Rate: 120, Date: '2026-09-12', Work_Order_Deleted: true },
    ],
    offers: [
        { ...ORG, Offer_ID: 'O1', Project_ID: 'P1', Offer_Number: 'P-1', Status: 'Prihvaćeno', Accepted_Date: '2026-08-20', Transport_Cost: 100, Client_Address: 'nebitno' },
        { ...ORG, Offer_ID: 'O2', Project_ID: 'P2', Offer_Number: 'P-2', Status: 'Prihvaćeno', Accepted_Date: '2026-07-01' },
        { ...ORG, Offer_ID: 'O3', Project_ID: 'P1', Offer_Number: 'P-3', Status: 'Nacrt' },
    ],
    offer_products: [
        { ...ORG, ID: 'op1', Offer_ID: 'O1', Product_ID: 'A', Product_Name: 'Ormar', Included: true, Quantity: 2, Selling_Price: 1100, Total_Price: 2200, Material_Cost: 140, Labor_Workers: 1, Labor_Days: 2, Labor_Daily_Rate: 120, Description: 'dugačak opis' },
        { ...ORG, ID: 'op2', Offer_ID: 'O1', Product_ID: 'B', Product_Name: 'Komoda', Included: true, Quantity: 1, Selling_Price: 700, Total_Price: 700, Material_Cost: 80 },
        { ...ORG, ID: 'op3', Offer_ID: 'O1', Product_ID: 'C', Product_Name: 'Polica', Included: false, Quantity: 1, Selling_Price: 300 },
        { ...ORG, ID: 'op4', Offer_ID: 'O2', Product_ID: 'D', Product_Name: 'Garderoba', Included: true, Quantity: 1, Selling_Price: 1200, Total_Price: 1200 },
        { ...ORG, ID: 'op5', Offer_ID: 'O3', Product_ID: 'C', Product_Name: 'Polica', Included: true, Quantity: 1, Selling_Price: 9999, Total_Price: 9999 },
    ],
    offer_extras: [
        { ...ORG, ID: 'e1', Offer_Product_ID: 'op1', Name: 'Rasvjeta', Quantity: 2, Unit: 'kom', Unit_Price: 25, Total: 50 },
        { ...ORG, ID: 'e2', Offer_Product_ID: 'op5', Name: 'Tuđe', Quantity: 1, Unit: 'kom', Unit_Price: 500, Total: 500 },
    ],
    worker_attendance: [
        { ...ORG, Attendance_ID: 't1', Worker_ID: 'R1', Worker_Name: 'Radnik Prvi', Date: '2026-09-10', Status: 'Prisutan' },
        { ...ORG, Attendance_ID: 't2', Worker_ID: 'R1', Worker_Name: 'Radnik Prvi', Date: '2026-09-12', Status: 'Prisutan' },
        { ...ORG, Attendance_ID: 't3', Worker_ID: 'R2', Worker_Name: 'Radnik Drugi', Date: '2026-09-22', Status: 'Teren' },
        { ...ORG, Attendance_ID: 't4', Worker_ID: 'R2', Worker_Name: 'Radnik Drugi', Date: '2026-09-23', Status: 'Bolovanje' },
        { ...ORG, Attendance_ID: 't5', Worker_ID: 'R3', Worker_Name: 'Radnik Treći', Date: '2026-10-01', Status: 'Prisutan' },
        { ...ORG, Attendance_ID: 't6', Worker_ID: 'R3', Worker_Name: 'Radnik Treći', Date: '2026-10-02', Status: 'Odsutan' },
    ],
};
const workers = [{ Worker_ID: 'R1', Name: 'Radnik Prvi' }, { Worker_ID: 'R2', Name: 'Radnik Drugi' }, { Worker_ID: 'R3', Name: 'Radnik Treći' }];

/** Stari put (preglednik): cijeli dokumenti, ponude upitom Status == Prihvaćeno, sve ugniježđeno. */
function oldRawInput(): AnalyticsInput {
    const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
    const items = clone(db.work_order_items);
    const workOrders = clone(db.work_orders).map(wo => ({ ...wo, items: items.filter(i => i.Work_Order_ID === wo.Work_Order_ID) }));
    const accepted = clone(db.offers).filter(o => o.Status === 'Prihvaćeno');
    const ids = new Set(accepted.map(o => o.Offer_ID));
    const products = clone(db.offer_products).filter(op => ids.has(op.Offer_ID))
        .map(op => ({ ...op, extras: db.offer_extras.filter(e => e.Offer_Product_ID === op.ID) }));
    const offers = accepted.map(o => ({ ...o, products: products.filter(p => p.Offer_ID === o.Offer_ID) }));
    return { projects: db.projects, offers, workOrders, logs: clone(db.work_logs), attendance: clone(db.worker_attendance), workers } as unknown as AnalyticsInput;
}

/** Novi put (server): samo polja iz ANALYTICS_FIELDS, ponude upitom Status == Prihvaćeno, pa sklapanje. */
function newRawParts(): AnalyticsRawParts {
    const F = ANALYTICS_FIELDS;
    return {
        workOrders: db.work_orders.map(d => pick(d, F.workOrders)),
        items: db.work_order_items.map(d => pick(d, F.items)),
        logs: db.work_logs.map(d => pick(d, F.logs)),
        offers: db.offers.filter(o => o.Status === 'Prihvaćeno').map(d => pick(d, F.offers)),
        offerProducts: db.offer_products.map(d => pick(d, F.offerProducts)),
        offerExtras: db.offer_extras.map(d => pick(d, F.offerExtras)),
        attendance: db.worker_attendance.map(d => pick(d, F.attendance)),
    } as unknown as AnalyticsRawParts;
}

describe('assembleAnalyticsRaw — sklapanje', () => {
    const raw = assembleAnalyticsRaw(newRawParts());

    test('stavke su ugniježđene u naloge, a stavka bez naloga ostaje u items', () => {
        expect(raw.workOrders.find(w => w.Work_Order_ID === 'W1')?.items?.map(i => i.ID)).toEqual(['a']);
        expect(raw.workOrders.find(w => w.Work_Order_ID === 'Z')?.items?.map(i => i.ID)).toEqual(['z', 'zp']);
        expect(raw.items.map(i => i.ID)).toContain('siroce');
    });

    test('samo prihvaćene ponude, sa svojim stavkama i dodacima', () => {
        expect(raw.offers.map(o => o.Offer_ID)).toEqual(['O1', 'O2']);
        const o1 = raw.offers[0];
        expect(o1.products?.map(p => p.Product_ID)).toEqual(['A', 'B', 'C']);
        expect(o1.products?.[0].extras).toEqual([{ Offer_Product_ID: 'op1', Total: 50 }]);
        expect(o1.products?.[1].extras).toEqual([]);
    });

    test('ponuda koja nije prihvaćena ne prolazi ni kad je pošalje upit', () => {
        const parts = newRawParts();
        parts.offers = db.offers.map(d => pick(d, ANALYTICS_FIELDS.offers)) as unknown as AnalyticsRawParts['offers'];
        expect(assembleAnalyticsRaw(parts).offers.map(o => o.Offer_ID)).toEqual(['O1', 'O2']);
    });

    test('nulirane dnevnice i dani bez prisustva se ne šalju', () => {
        expect(raw.logs.some(l => l.Work_Order_Deleted)).toBe(false);
        expect(raw.logs).toHaveLength(db.work_logs.length - 1);
        expect(raw.attendance.map(a => a.Status).sort()).toEqual(['Prisutan', 'Prisutan', 'Prisutan', 'Teren']);
    });

    test('polja koja analitika ne čita ne putuju', () => {
        const all = Object.values(ANALYTICS_FIELDS).flat() as string[];
        expect(all).not.toContain('Organization_ID');
        expect(all).not.toContain('Processes');
        expect(Object.keys(raw.logs[0]).sort()).toEqual(['Date', 'Daily_Rate', 'Day_Fraction', 'Product_ID', 'Work_Order_ID', 'Work_Order_Item_ID', 'Worker_ID', 'Worker_Name'].sort());
    });
});

describe('projekcija ne mijenja nijedan broj (stari put = novi put)', () => {
    const oldIn = oldRawInput();
    const raw = assembleAnalyticsRaw(newRawParts());
    const newIn: AnalyticsInput = { projects: db.projects, offers: raw.offers, workOrders: raw.workOrders, logs: raw.logs, attendance: raw.attendance, workers };

    const cases: Array<{ name: string; opts: Parameters<typeof computeAnalytics>[1] }> = [
        { name: 'Sve · aktivni', opts: { scope: 'active' } },
        { name: 'Sve · svi projekti', opts: { scope: 'all' } },
        { name: 'septembar · svi projekti', opts: { scope: 'all', from: '2026-09-01', to: '2026-09-30' } },
        { name: 'oktobar · aktivni', opts: { scope: 'active', from: '2026-10-01', to: '2026-10-31' } },
    ];
    test.each(cases)('$name', ({ opts }) => {
        const before = computeAnalytics(oldIn, opts);
        const after = computeAnalytics(newIn, opts);
        expect(after).toEqual(before);
        // Fikstura mora stvarno nešto računati — inače bi jednakost bila prazna.
        expect(before.products.length).toBeGreaterThan(0);
    });

    test('fikstura pokriva rad, prisustvo bez dnevnice i razne poslove', () => {
        const all = computeAnalytics(newIn, { scope: 'all' });
        expect(all.kpis.realized.count).toBeGreaterThan(0);
        expect(all.kpis.unbookedDays).toBeGreaterThan(0);
        expect(all.kpis.razni.labor).toBeGreaterThan(0);
        expect(all.workers.length).toBe(3);
    });
});
