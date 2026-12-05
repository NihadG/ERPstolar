// ════════════════════════════════════════════════════════════════════
// SIROVI PODACI ANALITIKE — oblik, polja i sklapanje (bez Firebasea).
//
// Analitika čita samo polja iz uskih tipova lib/projectFinance.ts (FinLog, FinItem…).
// Zato server (/api/analytics/raw) iz Firestorea vuče SAMO ta polja (.select), umjesto
// cijelih dokumenata kroz IndexedDB keš preglednika. Ova datoteka je jedino mjesto
// koje ta polja nabraja, a popisi su vezani za tipove: polje dodato u FinItem, a ne
// i ovdje, greška je pri kompajliranju, pa projekcija ne može tiho izgubiti podatak.
//
// Sklapanje (stavke → nalozi, stavke ponude → prihvaćene ponude) dijele server i
// klijentski rezervni put, da oba daju isti oblik.
// ════════════════════════════════════════════════════════════════════

import { isVoidedLog, type FinItem, type FinLog, type FinOffer, type FinOfferProduct, type FinWorkOrder } from './projectFinance';
import { PRESENT_STATUSES, type AAttendance } from './analytics';

/** Sve što Analitika treba iz baze — dohvaćeno JEDNOM, pa se filtrira u memoriji. */
export interface AnalyticsRaw {
    workOrders: FinWorkOrder[];     // sa .items
    items: FinItem[];               // sve stavke (i one čiji nalog više ne postoji)
    logs: FinLog[];                 // samo žive dnevnice
    offers: FinOffer[];             // samo prihvaćene, sa .products[].extras
    attendance: AAttendance[];      // samo prisutni dani (Prisutan / Teren)
}

export type RawOfferProduct = Omit<FinOfferProduct, 'extras'> & { ID: string; Offer_ID: string };
export interface RawOfferExtra { Offer_Product_ID: string; Total?: number }

/** Dijelovi kako dolaze iz baze, prije sklapanja. */
export interface AnalyticsRawParts {
    workOrders: FinWorkOrder[];
    items: FinItem[];
    logs: FinLog[];
    offers: FinOffer[];
    offerProducts: RawOfferProduct[];
    offerExtras: RawOfferExtra[];
    attendance: AAttendance[];
}

/** Svaki ključ tipa mora biti nabrojan (ni više ni manje) — inače TypeScript javlja grešku. */
type AllFields<T> = { readonly [K in keyof Required<T>]: true };
const fields = <T>(all: AllFields<T>) => Object.keys(all) as Array<keyof T & string>;

/** Polja koja se čitaju iz Firestorea, po kolekciji (Admin SDK `.select(...)`). */
export const ANALYTICS_FIELDS = {
    workOrders: fields<Omit<FinWorkOrder, 'items'>>({
        Work_Order_ID: true, Work_Order_Number: true, Name: true, Status: true, Work_Order_Type: true,
        Started_At: true, Completed_At: true,
    }),
    items: fields<FinItem>({
        ID: true, Work_Order_ID: true, Product_ID: true, Product_Name: true, Project_ID: true, Project_Name: true,
        Quantity: true, Status: true, Started_At: true, Completed_At: true, Item_Type: true, Linked_Item_ID: true,
        Product_Value: true, Material_Cost: true, Services_Total: true, Transport_Share: true, Other_Costs: true,
        Planned_Labor_Cost: true, Actual_Labor_Cost: true, Profit_Overrides: true,
    }),
    logs: fields<FinLog>({
        Work_Order_ID: true, Work_Order_Item_ID: true, Product_ID: true, Daily_Rate: true, Day_Fraction: true,
        Date: true, Worker_ID: true, Worker_Name: true, Work_Order_Deleted: true,
    }),
    offers: fields<Omit<FinOffer, 'products'>>({
        Offer_ID: true, Project_ID: true, Offer_Number: true, Status: true, Accepted_Date: true, Created_Date: true,
        Transport_Cost: true, Onsite_Assembly: true, Onsite_Discount: true,
    }),
    offerProducts: fields<RawOfferProduct>({
        ID: true, Offer_ID: true, Product_ID: true, Product_Name: true, Included: true, Quantity: true,
        Selling_Price: true, Total_Price: true, Material_Cost: true, Labor_Workers: true, Labor_Days: true,
        Labor_Daily_Rate: true,
    }),
    offerExtras: fields<RawOfferExtra>({ Offer_Product_ID: true, Total: true }),
    attendance: fields<AAttendance>({ Worker_ID: true, Worker_Name: true, Date: true, Status: true }),
} as const;

export const ACCEPTED_OFFER_STATUS = 'Prihvaćeno';

function groupBy<T>(list: T[], key: (x: T) => string): Map<string, T[]> {
    const m = new Map<string, T[]>();
    for (const x of list) {
        const k = key(x);
        const arr = m.get(k);
        if (arr) arr.push(x); else m.set(k, [x]);
    }
    return m;
}

/**
 * Sklopi sirove dijelove u oblik koji Analitika čita. Ništa se ne računa — samo se
 * slaže i izbacuje ono što nijedan proračun ne gleda: neprihvaćene ponude, nulirane
 * dnevnice obrisanih naloga (svuda se čitaju kroz liveLogs) i dani šihtarice u kojima
 * radnik nije bio na poslu (aggregateWorkers broji samo PRESENT_STATUSES).
 */
export function assembleAnalyticsRaw(p: AnalyticsRawParts): AnalyticsRaw {
    const itemsByWo = groupBy(p.items, it => it.Work_Order_ID || '');
    const workOrders = p.workOrders.map(wo => ({ ...wo, items: itemsByWo.get(wo.Work_Order_ID) || [] }));

    const accepted = p.offers.filter(o => o.Status === ACCEPTED_OFFER_STATUS);
    const acceptedIds = new Set(accepted.map(o => o.Offer_ID));
    const extrasByOp = groupBy(p.offerExtras, e => e.Offer_Product_ID);
    const productsByOffer = groupBy(
        p.offerProducts.filter(op => acceptedIds.has(op.Offer_ID)).map(op => ({ ...op, extras: extrasByOp.get(op.ID) || [] })),
        op => op.Offer_ID,
    );
    const offers = accepted.map(o => ({ ...o, products: productsByOffer.get(o.Offer_ID) || [] }));

    return {
        workOrders,
        items: p.items,
        logs: p.logs.filter(l => !isVoidedLog(l)),
        offers,
        attendance: p.attendance.filter(a => PRESENT_STATUSES.has(a.Status)),
    };
}
