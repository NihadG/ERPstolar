import {
    buildClientDirectory, canonicalClientName, clientFieldsForProject, clientKey,
    findSameClient, projectCountLabel, searchClients,
} from '../clients';
import type { Offer, Project } from '../types';

// Izmišljena imena — stvarni klijenti ne idu u repo.
const project = (id: string, client: string, extra: Partial<Project> = {}): Project => ({
    Project_ID: id, Organization_ID: 'org', Name: `Projekat ${id}`, Client_Name: client,
    Client_Phone: '', Client_Email: '', Address: '', Notes: '', Status: 'Nacrt',
    Created_Date: `2026-0${id}-01T00:00:00.000Z`, Deadline: '', ...extra,
} as Project);

describe('clientKey', () => {
    it('isti klijent bez obzira na kvačice, velika slova, razmake i redoslijed riječi', () => {
        expect(clientKey('Marko Đurić')).toBe(clientKey('marko duric'));
        expect(clientKey('Jozo  Jolić')).toBe(clientKey('jolic jozo'));
        expect(clientKey('Hotel-Lipa')).toBe(clientKey('hotel lipa'));
    });
    it('prazno ime nema ključ', () => {
        expect(clientKey('  ')).toBe('');
        expect(clientKey(undefined)).toBe('');
    });
});

describe('buildClientDirectory', () => {
    const projects = [
        project('1', 'Ivan Petrović', { Client_Phone: '061 111 222' }),
        project('2', 'Ivan Petrovic', { Client_Email: 'ivan@example.com' }),
        project('3', 'Ivan Petrović'),
        project('4', 'Hotel Lipa', { Client_Type: 'pravno', Client_ID_Number: '4200000000001' }),
    ];
    const dir = buildClientDirectory(projects);

    it('različiti zapisi istog imena su JEDAN klijent', () => {
        expect(dir).toHaveLength(2);
        const ivan = dir.find(c => c.key === clientKey('Ivan Petrović'))!;
        expect(ivan.projectCount).toBe(3);
        expect(ivan.spellings.sort()).toEqual(['Ivan Petrovic', 'Ivan Petrović']);
    });

    it('vodi se najčešći zapis (ovdje i onaj s kvačicama)', () => {
        expect(dir.find(c => c.key === clientKey('ivan petrovic'))!.name).toBe('Ivan Petrović');
    });

    it('kod izjednačenja prednost ima zapis s kvačicama', () => {
        const d = buildClientDirectory([project('1', 'Ana Kovačević'), project('2', 'Ana Kovacevic')]);
        expect(d[0].name).toBe('Ana Kovačević');
    });

    it('kontakt podaci dolaze s najnovijeg projekta koji ih ima', () => {
        const ivan = dir.find(c => c.key === clientKey('Ivan Petrović'))!;
        expect(ivan.phone).toBe('061 111 222');
        expect(ivan.email).toBe('ivan@example.com');
        expect(ivan.projectNames[0]).toBe('Projekat 3');
    });

    it('ponude s vlastitim klijentom ulaze u imenik (bez dupliranja)', () => {
        const offer = { Offer_ID: 'o1', Client_Name: 'Studio Kvadrat', Created_Date: '2026-05-01' } as Offer;
        const d = buildClientDirectory([{ ...project('5', 'Hotel Lipa'), offers: [offer] }], [offer]);
        const studio = d.find(c => c.name === 'Studio Kvadrat')!;
        expect(studio.projectCount).toBe(0);
        expect(d).toHaveLength(2);
    });
});

describe('prepoznavanje i upis', () => {
    const dir = buildClientDirectory([project('1', 'Ivan Petrović'), project('2', 'Ivan Petrović')]);

    it('findSameClient nalazi klijenta pod drugim zapisom', () => {
        expect(findSameClient('petrovic ivan', dir)?.name).toBe('Ivan Petrović');
        expect(findSameClient('Ivan', dir)).toBeNull();
    });

    it('canonicalClientName upisuje postojeći zapis, novo ime ostavlja', () => {
        expect(canonicalClientName(' ivan  petrovic ', dir)).toBe('Ivan Petrović');
        expect(canonicalClientName('Novi  Klijent', dir)).toBe('Novi Klijent');
    });
});

describe('searchClients', () => {
    const dir = buildClientDirectory([
        project('1', 'Ivan Petrović'),
        project('2', 'Ivana Kovač'),
        project('3', 'Hotel Lipa'),
    ]);

    it('bez upita vraća najskorije', () => {
        expect(searchClients('', dir).map(c => c.name)).toEqual(['Hotel Lipa', 'Ivana Kovač', 'Ivan Petrović']);
    });

    it('nalazi bez kvačica i po djelimičnom imenu', () => {
        expect(searchClients('petrovic', dir).map(c => c.name)).toEqual(['Ivan Petrović']);
        expect(searchClients('iva', dir).map(c => c.name).sort()).toEqual(['Ivan Petrović', 'Ivana Kovač']);
    });

    it('nalazi i po nazivu projekta', () => {
        expect(searchClients('projekat 3', dir).map(c => c.name)).toEqual(['Hotel Lipa']);
    });
});

describe('clientFieldsForProject', () => {
    const [c] = buildClientDirectory([project('1', 'Hotel Lipa', {
        Client_Type: 'pravno', Client_ID_Number: '4200000000001', Client_Phone: '033 000 000', Address: 'Lipa bb',
    })]);

    it('popunjava podatke klijenta, adresu samo kad je prazna', () => {
        expect(clientFieldsForProject(c, {})).toMatchObject({
            Client_Name: 'Hotel Lipa', Client_Type: 'pravno', Client_ID_Number: '4200000000001',
            Client_Phone: '033 000 000', Address: 'Lipa bb',
        });
        expect(clientFieldsForProject(c, { Address: 'Nova lokacija 5' }).Address).toBe('Nova lokacija 5');
    });
});

describe('projectCountLabel', () => {
    it('bosanski oblici', () => {
        expect([0, 1, 2, 4, 5, 11, 21, 22].map(projectCountLabel)).toEqual([
            'bez projekta', '1 projekat', '2 projekta', '4 projekta', '5 projekata', '11 projekata', '21 projekat', '22 projekta',
        ]);
    });
});
