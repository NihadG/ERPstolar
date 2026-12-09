// ════════════════════════════════════════════════════════════════════
// PLANIRANJE ROKA NALOGA
// Rok = projekcija planiranih radnih dana (suma "dani" po proizvodu iz ponude)
// na kalendar, počevši od dana početka naloga.
// Radni dan = svaki dan OSIM NEDJELJE i PRAZNIKA; subota po smjeni/rotaciji radnika.
//
// Pravilo dana (`isSaturdayWorking`) se kroz aplikaciju prosljeđuje kao funkcija
// za subotu; PRAZNICI putuju uz nju kao svojstvo `holidays` (withHolidays), pa ih
// poštuju svi koji već primaju pravilo — rok naloga, čarobnjak, Platno, model —
// bez mijenjanja potpisa. Neradan praznik je neradan i radnim danom.
// ════════════════════════════════════════════════════════════════════

function toISO(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Pravilo subote s praznicima koji putuju uz njega (vidi zaglavlje). */
export type DayRule = ((d: Date) => boolean) & { holidays?: ReadonlySet<string> };

/** Pravilo subote + praznici. Bez pravila subota radi (dosadašnji podrazumijevani slučaj). */
export function withHolidays(rule: ((d: Date) => boolean) | undefined, holidays: Iterable<string> | undefined): DayRule {
    const set = new Set(holidays || []);
    const base = rule || (() => true);
    const out = ((d: Date) => !set.has(toISO(d)) && base(d)) as DayRule;
    out.holidays = set.size ? set : (rule as DayRule | undefined)?.holidays;
    return out;
}

/** Je li dan praznik po pravilu (praznik je neradan i kad pada radnim danom). */
export function isHolidayFor(rule: ((d: Date) => boolean) | undefined, d: Date): boolean {
    return !!(rule as DayRule | undefined)?.holidays?.has(toISO(d));
}

/** Radni dan = nije nedjelja. (Subota je radni dan.) */
export function isWorkingDay(d: Date): boolean {
    return d.getDay() !== 0; // 0 = nedjelja
}

/**
 * Vrati ISO datum (YYYY-MM-DD) ROKA: datum `durationDays`-tog RADNOG dana,
 * računajući od `startISO` (start dan se broji kao 1. radni dan, ako je radni).
 * Nedjelje se preskaču; subota se računa — OSIM ako `isSaturdayWorking(d)` vrati false
 * (subotnja rotacija po radniku, vidi buildSaturdayChecker).
 * Primjeri (pon 2026-06-22 je ponedjeljak):
 *   workOrderDueDate('2026-06-22', 4) → '2026-06-25' (pon,uto,sri,čet)
 *   workOrderDueDate('2026-06-26', 4) → '2026-06-30' (pet,sub,[ned],pon,uto)
 */
export function workOrderDueDate(
    startISO: string,
    durationDays: number,
    isSaturdayWorking?: (d: Date) => boolean
): string {
    const start = new Date(startISO + 'T00:00:00');
    if (isNaN(start.getTime())) return startISO;
    const working = (d: Date): boolean => {
        const dow = d.getDay();
        if (dow === 0) return false;                                   // nedjelja — ne radi
        if (isHolidayFor(isSaturdayWorking, d)) return false;          // praznik
        if (dow === 6) return isSaturdayWorking ? isSaturdayWorking(d) : true; // subota — rotacija/po defaultu radi
        return true;                                                  // pon–pet
    };
    const d = new Date(start);
    while (!working(d)) d.setDate(d.getDate() + 1);  // pomakni na prvi radni dan
    if (!durationDays || durationDays <= 0) return toISO(d);
    let counted = 1; // `d` je 1. radni dan
    while (counted < durationDays) {
        d.setDate(d.getDate() + 1);
        if (working(d)) counted++;
    }
    return toISO(d);
}

/** Današnji datum kao lokalni ISO (bez UTC pomaka). */
export function todayISO(): string {
    return toISO(new Date());
}

/**
 * Cijeli kalendarski dani od `fromISO` (default danas) do `iso`.
 * Pozitivno = u budućnosti, 0 = danas, negativno = prošlost. null kad datum fali/nije validan.
 */
export function daysUntil(iso?: string | null, fromISO?: string): number | null {
    if (!iso) return null;
    const target = new Date(iso.split('T')[0] + 'T00:00:00');
    const base = new Date((fromISO || todayISO()) + 'T00:00:00');
    if (isNaN(target.getTime()) || isNaN(base.getTime())) return null;
    return Math.round((target.getTime() - base.getTime()) / 86400000);
}

// ════════════════════════════════════════════════════════════════════
// SUBOTNJA ROTACIJA PO RADNIKU (auto iz šihtarice)
//
// Dva obrasca postoje u pogonu i NE smiju se pobrkati: radnik koji radi SVAKU
// subotu (stalan) i radnik koji ih ALTERNIRA (svaku drugu). Zato se gleda zadnji
// PAR uzastopnih subota (razmak tačno 7 dana):
//   • isti ishod u paru  → stalan režim → ponovi zadnju subotu (radi/ne kao zadnju),
//   • različit ishod      → alternacija → projekcija parnošću sedmica od zadnje.
// Kad nema uzastopnog para (jedan zapis ili rupe u šihtarici) → alternacija od
// zadnjeg zapisa. Bez ijednog zapisa → radi (da rok ne bude predug).
//
// VAŽNO: gledaju se SAMO subote koje govore o rotaciji — radio (Prisutan/Teren)
// ili slobodan po rotaciji (Vikend). Odsustva iz drugih razloga (Odmor, Bolovanje,
// Odsutan, Praznik) se PRESKAČU: da se ne preskaču, odmor bi lažno izgledao kao
// „ne radi tu subotu" i pokvario procjenu — radnik koji inače radi svaku subotu
// ispao bi kao da alternira. Procjena „gleda kroz" odsustvo na stvarni obrazac.
// ════════════════════════════════════════════════════════════════════

export interface AttendanceLite { Worker_ID: string; Date: string; Status: string }

const SATURDAY = 6;
const WORKED_STATUSES = new Set(['Prisutan', 'Teren']);
/** Subota koja NE nosi signal rotacije — odsustvo iz drugih razloga; preskače se. */
const NON_ROTATION_STATUSES = new Set(['Odmor', 'Bolovanje', 'Odsutan', 'Praznik']);
/** Koliko zadnjih (relevantnih) subotnjih zapisa ulazi u procjenu rotacije. */
const SATURDAY_LOOKBACK = 3;

/**
 * Da li `workerId` radi subotu `saturdayISO`, procijenjeno iz zadnjih do tri
 * RELEVANTNE subotnja zapisa u šihtarici (vidi objašnjenje režima iznad).
 *
 * Primjer korisnika: radio zadnju, nije pretprošlu, radio treću pozadi (W, ne, W)
 * → zadnji par (W, ne) je RAZLIČIT → alternacija → sljedeću subotu NE radi.
 */
export function workerWorksSaturday(workerId: string, saturdayISO: string, attendance: AttendanceLite[]): boolean {
    const target = new Date(saturdayISO + 'T00:00:00');
    if (isNaN(target.getTime()) || target.getDay() !== SATURDAY) return true;

    // Subotnji zapisi radnika PRIJE ciljane subote (razmak u sedmicama + ishod).
    // Odsustva (odmor/bolovanje/izostanak/praznik) se ne broje — nisu signal rotacije.
    const recs: { weeksBefore: number; worked: boolean }[] = [];
    for (const a of attendance) {
        if (a.Worker_ID !== workerId) continue;
        const d = new Date(a.Date + 'T00:00:00');
        if (isNaN(d.getTime()) || d.getDay() !== SATURDAY || d >= target) continue;
        if (NON_ROTATION_STATUSES.has(a.Status)) continue;   // odmor/bolovanje/… → preskoči
        recs.push({
            weeksBefore: Math.round((target.getTime() - d.getTime()) / (7 * 86400000)),
            worked: WORKED_STATUSES.has(a.Status),
        });
    }
    if (!recs.length) return true;                        // nema relevantne istorije → radi

    recs.sort((x, y) => x.weeksBefore - y.weeksBefore);   // najskoriji prvi
    const recent = recs.slice(0, SATURDAY_LOOKBACK);
    const r0 = recent[0];

    // Alternacija: ishod se mijenja svake sedmice → parnost razmaka do r0.
    const alternate = r0.weeksBefore % 2 === 0 ? r0.worked : !r0.worked;

    // Zadnji par UZASTOPNIH subota (razmak 1 sedmica) određuje režim.
    for (let i = 0; i < recent.length - 1; i++) {
        if (recent[i + 1].weeksBefore - recent[i].weeksBefore === 1) {
            return recent[i].worked === recent[i + 1].worked
                ? r0.worked      // stalan režim → ponovi zadnju subotu
                : alternate;     // alternacija → projekcija parnošću
        }
    }
    return alternate;            // nema uzastopnog para → alternacija od zadnje
}

/**
 * Subotnja smjena (Worker.Saturday_Anchor): radnik radi subotu `anchorISO` i svaku drugu od nje,
 * unaprijed i unazad. Null kad smjena nije zadata ili `saturdayISO` nije subota.
 */
export function shiftWorksSaturday(anchorISO: string | undefined, saturdayISO: string): boolean | null {
    if (!anchorISO) return null;
    const a = new Date(anchorISO + 'T12:00:00Z'), s = new Date(saturdayISO + 'T12:00:00Z');
    if (isNaN(a.getTime()) || isNaN(s.getTime()) || s.getUTCDay() !== SATURDAY) return null;
    const weeks = Math.round((s.getTime() - a.getTime()) / (7 * 86400000));
    return weeks % 2 === 0;
}

export interface WorkerShiftLite { Worker_ID: string; Saturday_Anchor?: string }

export interface ShiftGroup<T> { key: string; label: string; items: T[] }

/**
 * Radnici grupisani po subotnjoj smjeni (za šihtaricu i knjiženje): smjena čija je radna subota
 * najbliža (od `todayISO`) ide prva, „Bez smjene" zadnja. Naziv kaže sljedeće dvije radne subote.
 * Isti redoslijed u grupi kao na ulazu.
 */
export function groupByShift<T>(items: T[], anchorOf: (item: T) => string | undefined, todayISO: string): ShiftGroup<T>[] {
    const nextSat = (anchor: string) => {
        const t = Date.parse(todayISO + 'T12:00:00Z');
        for (let d = t; d < t + 15 * 86400000; d += 86400000) {
            const iso = new Date(d).toISOString().slice(0, 10);
            if (shiftWorksSaturday(anchor, iso)) return iso;
        }
        return '';
    };
    const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`;
    const groups = new Map<string, ShiftGroup<T> & { first: string }>();
    for (const it of items) {
        const anchor = anchorOf(it);
        const first = anchor ? nextSat(anchor) : '';
        const key = first || 'bez';
        if (!groups.has(key)) {
            const second = first ? new Date(Date.parse(first + 'T12:00:00Z') + 14 * 86400000).toISOString().slice(0, 10) : '';
            groups.set(key, { key, first, items: [], label: first ? `Smjena · subote ${dm(first)}, ${dm(second)}…` : 'Bez subotnje smjene' });
        }
        groups.get(key)!.items.push(it);
    }
    return Array.from(groups.values())
        .sort((a, b) => (a.first ? 0 : 1) - (b.first ? 0 : 1) || a.first.localeCompare(b.first))
        .map(({ first: _f, ...g }) => g);
}

/**
 * Provjera za rok: subota je RADNA za nalog ako je BAR JEDAN dodijeljeni radnik radi.
 * Radnik sa subotnjom smjenom (`workers`) ide po smjeni; ostali po šihtarici.
 * Nema dodijeljenih radnika → subota radna (shop-level fallback).
 */
export function buildSaturdayChecker(workerIds: string[], attendance: AttendanceLite[], workers: WorkerShiftLite[] = [], holidays?: Iterable<string>): DayRule {
    const anchors = new Map(workers.filter(w => w.Saturday_Anchor).map(w => [w.Worker_ID, w.Saturday_Anchor!]));
    return withHolidays((d: Date) => {
        if (!workerIds.length) return true;
        const iso = toISO(d);
        return workerIds.some(w => shiftWorksSaturday(anchors.get(w), iso) ?? workerWorksSaturday(w, iso, attendance));
    }, holidays);
}

// ════════════════════════════════════════════════════════════════════
// SEDMIČNI KAPACITET (Planer): raspoloživi radnik-dani vs planirani
// raspoloživo = radnici × radni dani sedmice (ned isključena; subota po
//   rotaciji radnika; budući unosi u šihtarici imaju prednost — Odmor/
//   Bolovanje oduzima, Prisutan/Teren garantuje dan)
// planirano = preostali planirani radnik-dani aktivnih naloga, ravnomjerno
//   po radnim danima preostalog raspona naloga (prekoračen rok → ova sedmica)
// ════════════════════════════════════════════════════════════════════

const ABSENT_STATUSES = new Set(['Odsutan', 'Bolovanje', 'Odmor', 'Vikend', 'Praznik']);

export interface CapacityOrderInput {
    id: string;
    startISO: string;             // efektivni početak (Started_At || Planned_Start_Date || danas)
    endISO: string;               // rok (Due_Date/Planned_End_Date); prazan → tretiraj kao startISO
    remainingWorkerDays: number;  // planirani − potrošeni radnik-dani (≥ 0)
}

export interface WeekCapacity {
    weekStartISO: string;  // ponedjeljak
    weekEndISO: string;    // nedjelja
    available: number;     // raspoloživi radnik-dani
    planned: number;       // planirani radnik-dani
    ratio: number | null;  // planned/available (null kad je available 0)
}

function mondayOf(iso: string): Date {
    const d = new Date(iso + 'T00:00:00');
    const dow = d.getDay(); // 0=ned
    d.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1));
    return d;
}

/** Radni dani (pon–sub, shop-level) u [fromISO, untilISO], uključivo. */
function shopWorkingDays(fromISO: string, untilISO: string): string[] {
    const out: string[] = [];
    const d = new Date(fromISO + 'T00:00:00');
    const end = new Date(untilISO + 'T00:00:00');
    if (isNaN(d.getTime()) || isNaN(end.getTime())) return out;
    while (d <= end) {
        if (d.getDay() !== 0) out.push(toISO(d));
        d.setDate(d.getDate() + 1);
    }
    return out;
}

export function weeklyCapacity(
    fromISO: string,
    numWeeks: number,
    workerIds: string[],
    attendance: AttendanceLite[],
    orders: CapacityOrderInput[],
    workers: WorkerShiftLite[] = []
): WeekCapacity[] {
    const anchors = new Map(workers.filter(w => w.Saturday_Anchor).map(w => [w.Worker_ID, w.Saturday_Anchor!]));
    if (numWeeks <= 0) return [];
    const weekStart = mondayOf(fromISO);
    const attByKey = new Map<string, string>(); // workerId|date → status
    for (const a of attendance) attByKey.set(`${a.Worker_ID}|${a.Date}`, a.Status);

    // Raspodjela planiranih dana po datumu (jednom za sve sedmice)
    const plannedByDate = new Map<string, number>();
    for (const o of orders) {
        if (o.remainingWorkerDays <= 0) continue;
        const start = o.startISO < fromISO ? fromISO : o.startISO;   // prošlost ne planiramo
        const end = o.endISO && o.endISO >= start ? o.endISO : start; // prekoračen/bez roka → sabij na start
        const span = shopWorkingDays(start, end);
        if (span.length === 0) continue;
        const perDay = o.remainingWorkerDays / span.length;
        for (const day of span) plannedByDate.set(day, (plannedByDate.get(day) || 0) + perDay);
    }

    const weeks: WeekCapacity[] = [];
    for (let wk = 0; wk < numWeeks; wk++) {
        const ws = new Date(weekStart);
        ws.setDate(ws.getDate() + wk * 7);
        const we = new Date(ws);
        we.setDate(we.getDate() + 6);

        let available = 0;
        let planned = 0;
        const d = new Date(ws);
        while (d <= we) {
            const iso = toISO(d);
            const dow = d.getDay();
            if (dow !== 0) {
                planned += plannedByDate.get(iso) || 0;
                for (const w of workerIds) {
                    const marked = attByKey.get(`${w}|${iso}`);
                    if (marked) {
                        // budući unos u šihtarici ima prednost (planiran odmor / potvrđen rad)
                        if (!ABSENT_STATUSES.has(marked)) available += 1;
                    } else if (dow === 6) {
                        if (shiftWorksSaturday(anchors.get(w), iso) ?? workerWorksSaturday(w, iso, attendance)) available += 1;
                    } else {
                        available += 1;
                    }
                }
            }
            d.setDate(d.getDate() + 1);
        }

        const r2 = (n: number) => Math.round(n * 100) / 100;
        weeks.push({
            weekStartISO: toISO(ws),
            weekEndISO: toISO(we),
            available: r2(available),
            planned: r2(planned),
            ratio: available > 0 ? r2(planned / available) : null,
        });
    }
    return weeks;
}

// ════════════════════════════════════════════════════════════════════
// PLANIRANI DANI — dani iz ponude su PO KOMADU (kao i trošak rada:
// radnici × dani × dnevnica × količina), pa je posao proizvoda dani × količina.
// Jedno mjesto za ponudu, auto-rok, planer i karticu naloga (ispravke 30.10.2026).
// ════════════════════════════════════════════════════════════════════

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Ukupno dana i radnik-dana za redove ponude/naloga (dani po komadu × količina). */
export function offerWorkDays(rows: { days?: number; quantity?: number; workers?: number }[]): { days: number; workerDays: number } {
    let days = 0, workerDays = 0;
    for (const r of rows) {
        const d = (r.days || 0) * (r.quantity || 1);
        if (d <= 0) continue;
        days += d;
        workerDays += d * (r.workers || 1);
    }
    return { days: r1(days), workerDays: r1(workerDays) };
}

/** Planirani dani stavke naloga: Planned_Labor_Days (po komadu) × količina stavke. */
export function itemPlannedDays(item: { Planned_Labor_Days?: number; Quantity?: number }): number {
    const d = item.Planned_Labor_Days || 0;
    return d > 0 ? d * (item.Quantity || 1) : 0;
}

/**
 * „12,5" — dani s najviše jednom decimalom, bez suvišne nule.
 * hr-HR, ne bs-BA: Chrome nema podatke za bosanski pa bi pao na en-US („12.5").
 */
export function formatDays(n: number): string {
    return r1(n).toLocaleString('hr-HR', { maximumFractionDigits: 1 });
}

// ════════════════════════════════════════════════════════════════════
// PLANIRANO vs POTROŠENO RADNIK-DANA
// Jedinica poređenja = RADNIK-DAN (direktno skalira trošak rada):
//   planirano = Σ (Planned_Labor_Workers||1) × Planned_Labor_Days × Quantity po stavci
//   potrošeno = Σ Day_Fraction iz work logova (= Σ Actual_Labor_Days sync-ovano
//               kroz recalculateWorkOrder kad logovi nisu pri ruci)
// ════════════════════════════════════════════════════════════════════

export interface DaysProgressItem {
    ID?: string;
    Planned_Labor_Days?: number;
    Planned_Labor_Workers?: number;
    Actual_Labor_Days?: number;
    Quantity?: number;
}

export interface DaysProgressLog {
    Work_Order_Item_ID?: string;
    Day_Fraction?: number;
}

export interface DaysProgress {
    planned: number;   // planirani radnik-dani (0 = nema plana)
    actual: number;    // potrošeni radnik-dani
    ratio: number | null; // actual/planned; null kad nema plana
}

/**
 * Planirani vs potrošeni radnik-dani naloga.
 * Ako su `workLogs` dati, potrošeno = Σ Day_Fraction logova stavki naloga (svjež izvor);
 * inače koristi `Actual_Labor_Days` sync-ovan na stavkama (recalculateWorkOrder).
 */
export function plannedVsActualDays(items: DaysProgressItem[], workLogs?: DaysProgressLog[]): DaysProgress {
    const planned = items.reduce((s, it) => s + itemPlannedDays(it) * (it.Planned_Labor_Workers || 1), 0);
    let actual: number;
    if (workLogs) {
        const itemIds = new Set(items.map(it => it.ID).filter(Boolean));
        actual = workLogs.reduce((s, wl) =>
            wl.Work_Order_Item_ID && itemIds.has(wl.Work_Order_Item_ID) ? s + (wl.Day_Fraction ?? 1) : s, 0);
    } else {
        actual = items.reduce((s, it) => s + (it.Actual_Labor_Days || 0), 0);
    }
    const round2 = (n: number) => Math.round(n * 100) / 100;
    return {
        planned: round2(planned),
        actual: round2(actual),
        ratio: planned > 0 ? round2(actual / planned) : null,
    };
}

/**
 * Broj stavki bez planiranih dana (Planned_Labor_Days<=0) — takve stavke doprinose 0 danu
 * auto-roku (workOrderDueDate) i 0 opterećenja planeru (weeklyCapacity), pa i rok i planer
 * mogu biti potcijenjeni dok se ponuda ne dopuni (inkrementalni tok popunjavanja proizvoda).
 * Samo advisory — ne mijenja nikakvu schedule/kalkulacionu logiku.
 */
export function itemsWithoutPlannedDays(items: Pick<DaysProgressItem, 'Planned_Labor_Days'>[]): number {
    return items.reduce((n, it) => n + ((it.Planned_Labor_Days || 0) <= 0 ? 1 : 0), 0);
}
