// ════════════════════════════════════════════════════════════════════
// KLIJENTI — imenik izveden iz projekata (i ponuda s vlastitim klijentom)
//
// Klijent nema svoju kolekciju: ime, telefon, email, tip i JIB/PDV se
// upisuju u svaki projekat. Zato je isti čovjek znao postati „dva klijenta"
// („Igor Gavrilović" i „Igor Gavrilovic"). Imenik ovdje skuplja sve
// zapise i svodi ih na jedan ključ — bez kvačica, malim slovima, riječi
// poredane — pa forma može:
//   • ponuditi postojeće klijente dok se kuca (i popuniti ostala polja),
//   • prepoznati da je upisano ime već poznato pod drugim zapisom,
//   • pri snimanju upisati ime onako kako je klijent već vođen.
//
// Čista logika, bez Firestorea — testovi u lib/__tests__/clients.test.ts.
// ════════════════════════════════════════════════════════════════════

import type { Offer, Project } from './types';
import { normalizeForSearch, searchTokens, searchScore } from './searchMatch';

export interface ClientRecord {
    /** Ključ istog klijenta: bez kvačica, mala slova, riječi poredane. */
    key: string;
    /** Zapis imena kako ga ERP vodi (najčešći, pa onaj s kvačicama, pa najnoviji). */
    name: string;
    phone: string;
    email: string;
    /** Adresa sa zadnjeg projekta/ponude — projekat je lokacija, pa se nudi samo kad je polje prazno. */
    address: string;
    type: 'fizicko' | 'pravno';
    idNumber: string;
    pdvNumber: string;
    projectCount: number;
    /** Nazivi projekata ovog klijenta, najnoviji prvi. */
    projectNames: string[];
    /** Svi zapisi imena koji se svode na isti ključ (za upozorenje o duplikatu). */
    spellings: string[];
    /** ISO datum najnovijeg projekta/ponude. */
    lastUsed: string;
}

/** Isti klijent = isti ključ: „Jolić Jozo", „jozo jolic" i „Jozo  Jolić" → „jolic jozo". */
export function clientKey(name: string | null | undefined): string {
    return normalizeForSearch(name)
        .replace(/[^a-z0-9]+/g, ' ')
        .split(' ')
        .filter(Boolean)
        .sort()
        .join(' ');
}

interface Source {
    name: string;
    phone?: string;
    email?: string;
    address?: string;
    type?: 'fizicko' | 'pravno';
    idNumber?: string;
    pdvNumber?: string;
    date: string;
    projectName?: string;
    isProject: boolean;
}

/** Koliko slova s kvačicom — „Gavrilović" je tačniji zapis od „Gavrilovic". */
function diacriticCount(s: string): number {
    let n = 0;
    for (const ch of s) if (/[čćšžđČĆŠŽĐ]/.test(ch)) n++;
    return n;
}

function pickName(sources: Source[]): string {
    const counts = new Map<string, { n: number; last: string }>();
    for (const s of sources) {
        const name = s.name.trim().replace(/\s+/g, ' ');
        const c = counts.get(name) || { n: 0, last: '' };
        c.n++;
        if (s.date > c.last) c.last = s.date;
        counts.set(name, c);
    }
    return [...counts.entries()].sort((a, b) =>
        b[1].n - a[1].n
        || diacriticCount(b[0]) - diacriticCount(a[0])
        || (b[1].last > a[1].last ? 1 : b[1].last < a[1].last ? -1 : 0),
    )[0][0];
}

/** Prvo neprazno polje s najnovijeg izvora. */
function latest(sources: Source[], field: keyof Source): string {
    for (const s of sources) {
        const v = s[field];
        if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
}

/**
 * Imenik klijenata iz projekata i ponuda koje imaju vlastitog klijenta.
 * Ponude se uzimaju iz argumenta i iz `project.offers` (ako su učitane).
 */
export function buildClientDirectory(projects: Project[], offers: Offer[] = []): ClientRecord[] {
    const groups = new Map<string, Source[]>();
    const add = (s: Source) => {
        const key = clientKey(s.name);
        if (!key) return;
        const list = groups.get(key);
        if (list) list.push(s); else groups.set(key, [s]);
    };

    const seenOffers = new Set<string>();
    const addOffer = (o: Offer) => {
        if (!o?.Client_Name || seenOffers.has(o.Offer_ID)) return;
        seenOffers.add(o.Offer_ID);
        add({
            name: o.Client_Name, phone: o.Client_Phone, email: o.Client_Email, address: o.Client_Address,
            type: o.Client_Type, idNumber: o.Client_ID_Number, pdvNumber: o.Client_PDV_Number,
            date: o.Created_Date || '', isProject: false,
        });
    };

    for (const p of projects) {
        if (p.Client_Name) add({
            name: p.Client_Name, phone: p.Client_Phone, email: p.Client_Email, address: p.Address,
            type: p.Client_Type, idNumber: p.Client_ID_Number, pdvNumber: p.Client_PDV_Number,
            date: p.Created_Date || '', projectName: p.Name || '', isProject: true,
        });
        for (const o of p.offers || []) addOffer(o);
    }
    for (const o of offers) addOffer(o);

    const out: ClientRecord[] = [];
    for (const [key, raw] of groups) {
        const sources = [...raw].sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : 0));
        const projectsOf = sources.filter(s => s.isProject);
        const type = sources.find(s => s.type)?.type || 'fizicko';
        out.push({
            key,
            name: pickName(sources),
            phone: latest(sources, 'phone'),
            email: latest(sources, 'email'),
            address: latest(sources, 'address'),
            type,
            idNumber: latest(sources, 'idNumber'),
            pdvNumber: latest(sources, 'pdvNumber'),
            projectCount: projectsOf.length,
            projectNames: projectsOf.map(s => s.projectName || '').filter(Boolean),
            spellings: [...new Set(sources.map(s => s.name.trim().replace(/\s+/g, ' ')))],
            lastUsed: sources[0]?.date || '',
        });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, 'hr'));
}

/** Klijent s istim ključem (isti čovjek, možda drugačije napisan) ili null. */
export function findSameClient(name: string | null | undefined, directory: ClientRecord[]): ClientRecord | null {
    const key = clientKey(name);
    if (!key) return null;
    return directory.find(c => c.key === key) || null;
}

/**
 * Ime za upis: ako je klijent već poznat pod drugim zapisom, vrati taj zapis
 * (da ostane JEDAN klijent); inače upisano ime, samo očišćenih razmaka.
 */
export function canonicalClientName(name: string, directory: ClientRecord[]): string {
    const clean = (name || '').trim().replace(/\s+/g, ' ');
    const same = findSameClient(clean, directory);
    return same ? same.name : clean;
}

/**
 * Prijedlozi za polje „Klijent": bez upita najskoriji klijenti, s upitom
 * najbolji pogoci (ime prije telefona/emaila/naziva projekta).
 */
export function searchClients(query: string, directory: ClientRecord[], limit = 8): ClientRecord[] {
    const tokens = searchTokens(query);
    if (tokens.length === 0) {
        return [...directory]
            .sort((a, b) => (b.lastUsed > a.lastUsed ? 1 : b.lastUsed < a.lastUsed ? -1 : 0))
            .slice(0, limit);
    }
    return directory
        .map(c => ({ c, score: searchScore(tokens, c.name, c.spellings.join(' '), c.phone, c.email, c.projectNames.join(' ')) }))
        .filter(x => x.score > 0)
        .sort((a, b) => b.score - a.score || b.c.projectCount - a.c.projectCount || a.c.name.localeCompare(b.c.name, 'hr'))
        .slice(0, limit)
        .map(x => x.c);
}

/** „3 projekta" / „1 projekat" / „bez projekta". */
export function projectCountLabel(n: number): string {
    if (n === 0) return 'bez projekta';
    const mod10 = n % 10, mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return `${n} projekat`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} projekta`;
    return `${n} projekata`;
}

/** Polja projekta koja izbor klijenta popunjava (adresa samo ako je prazna — projekat je lokacija). */
export function clientFieldsForProject(c: ClientRecord, current: Partial<Project>): Partial<Project> {
    return {
        Client_Name: c.name,
        Client_Phone: c.phone || current.Client_Phone || '',
        Client_Email: c.email || current.Client_Email || '',
        Client_Type: c.type,
        Client_ID_Number: c.idNumber || (c.type === 'pravno' ? current.Client_ID_Number || '' : ''),
        Client_PDV_Number: c.pdvNumber || (c.type === 'pravno' ? current.Client_PDV_Number || '' : ''),
        Address: (current.Address || '').trim() ? current.Address : c.address,
    };
}
