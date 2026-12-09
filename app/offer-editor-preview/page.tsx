'use client';

// ════════════════════════════════════════════════════════════════════
// /offer-editor-preview — editor ponude, izbor projekta za uvoz i polje
// „Klijent" bez prijave
//
// Renderuje PRAVE komponente nad izmišljenim podacima (imena su izmišljena):
//   (bez ?v)   — OffersTab, otvoren editor ponude (Nacrt, rabat uključen)
//   ?v=locked  — ista ponuda kao Poslano: zaključani redovi + baner
//   ?v=list    — lista ponuda (odatle „Nova ponuda")
//   ?v=pick    — izbor projekta za CSV/AI uvoz (ProjectPickList)
//   ?v=client  — polje „Klijent" (ClientPicker) u formi projekta
//
// Snimanje ne prolazi (nema prijave) — provjerava se raspored, ne upis.
// U produkciji ruta ne postoji.
// ════════════════════════════════════════════════════════════════════

import { useEffect, useMemo, useState } from 'react';
import { notFound } from 'next/navigation';
import OffersTab from '@/components/tabs/OffersTab';
import Modal from '@/components/ui/Modal';
import ProjectPickList from '@/components/ui/ProjectPickList';
import ClientPicker from '@/components/ui/ClientPicker';
import MobileProjectModal from '@/components/tabs/mobile/MobileProjectModal';
import { buildClientDirectory, clientFieldsForProject } from '@/lib/clients';
import { useIsMobile } from '@/hooks/useIsMobile';
import type { Offer, OfferProduct, Product, Project } from '@/lib/types';

export const dynamic = 'force-dynamic';

const ORG = 'demo';

const product = (id: string, name: string, w: number, h: number, d: number, qty: number, mat: number): Product => ({
    Product_ID: id, Organization_ID: ORG, Project_ID: 'pr-lipa', Name: name,
    Width: w, Height: h, Depth: d, Quantity: qty, Status: 'Na čekanju', Material_Cost: mat, Notes: '',
} as unknown as Product);

const LIPA_PRODUCTS: Product[] = [
    product('p1', 'Poz 1 - Recepcijski pult', 3500, 1000, 745, 1, 1998),
    product('p2', 'Poz 2 - Retropult komoda', 5200, 540, 400, 1, 2496),
    product('p3', 'Poz 3 - Retropult City light', 5600, 2200, 200, 1, 1944.16),
    product('p4', 'Poz 4 - Obloge zidova u lobiju s integrisanom LED rasvjetom i skrivenim vratima tehničke prostorije', 6200, 2800, 40, 1, 3820.5),
    product('p5', 'Poz 5 - Ormar garderoba', 2400, 2600, 600, 2, 1610),
    product('p6', 'Poz 6 - Stol konferencijski', 3200, 750, 1200, 1, 1180),
    product('p7', 'Poz 7 - Polica zidna', 1200, 300, 250, 4, 145.8),
    product('p8', 'Poz 8 - Vitrina', 900, 2100, 450, 2, 890),
    product('p9', 'Poz 9 - Klupa sa tapacirom', 1800, 450, 500, 1, 640),
    product('p10', 'Poz 10 - Akustični paneli', 600, 600, 40, 12, 38.5),
    product('p11', 'Poz 11 - Pregradni zid', 4000, 2600, 100, 1, 1420),
];

const PROJECTS: Project[] = [
    {
        Project_ID: 'pr-lipa', Organization_ID: ORG, Name: 'Hotel Lipa — recepcija i lobi', Client_Name: 'Studio Lipa d.o.o.',
        Client_Phone: '033 000 111', Client_Email: 'ured@lipa.example', Client_Type: 'pravno', Client_ID_Number: '4200000000017',
        Address: 'Obala 12, Mostar', Notes: '', Status: 'Ponuđeno', Created_Date: '2026-11-20T09:00:00.000Z', Deadline: '',
        products: LIPA_PRODUCTS,
    } as Project,
    { Project_ID: 'pr-2', Organization_ID: ORG, Name: 'Kuhinja i dnevni boravak', Client_Name: 'Ivan Petrović', Client_Phone: '061 222 333', Client_Email: '', Address: 'Kralja Tvrtka 5, Sarajevo', Notes: '', Status: 'U proizvodnji', Created_Date: '2026-10-02T09:00:00.000Z', Deadline: '', products: LIPA_PRODUCTS.slice(0, 3) } as Project,
    { Project_ID: 'pr-3', Organization_ID: ORG, Name: 'Garderoba spavaća soba', Client_Name: 'Ivan Petrovic', Client_Phone: '', Client_Email: 'ivan@example.com', Address: '', Notes: '', Status: 'Nacrt', Created_Date: '2026-11-28T09:00:00.000Z', Deadline: '', products: LIPA_PRODUCTS.slice(0, 1) } as Project,
    { Project_ID: 'pr-4', Organization_ID: ORG, Name: 'Restoran Lipa — šank', Client_Name: 'Studio Lipa d.o.o.', Client_Phone: '', Client_Email: '', Client_Type: 'pravno', Address: 'Obala 12, Mostar', Notes: '', Status: 'Ponuđeno', Created_Date: '2026-12-01T09:00:00.000Z', Deadline: '', products: [] } as Project,
    { Project_ID: 'pr-5', Organization_ID: ORG, Name: 'Ured — recepcija', Client_Name: 'Ana Kovačević', Client_Phone: '', Client_Email: '', Address: '', Notes: '', Status: 'Završeno', Created_Date: '2026-06-11T09:00:00.000Z', Deadline: '', Hidden: true, products: [] } as Project,
    { Project_ID: 'pr-6', Organization_ID: ORG, Name: '', Client_Name: 'Marko Đurić', Client_Phone: '', Client_Email: '', Address: 'Stup 3, Sarajevo', Notes: '', Status: 'Nacrt', Created_Date: '2026-09-03T09:00:00.000Z', Deadline: '', products: [] } as Project,
];

/** Cijene kao na snimku ekrana (radnici, dani, dnevnica, marža, rabat). */
const PRICED: Record<string, [number, number, number, number, number]> = {
    p1: [2, 7, 130, 12000, 5],
    p2: [2, 3, 130, 4000, 5],
    p3: [2, 3, 130, 4000, 5],
    p4: [3, 6, 130, 9000, 5],
    p5: [2, 2.5, 130, 1800, 5],
    p6: [1, 2, 130, 1400, 5],
    p7: [1, 0.3, 130, 90, 0],
    p8: [2, 1.5, 130, 950, 5],
};

function buildOffer(status: string): Offer {
    const products: OfferProduct[] = LIPA_PRODUCTS.map(p => {
        const priced = PRICED[p.Product_ID];
        const [w, d, r, m, dp] = priced || [0, 0, 0, 0, 0];
        const extras = p.Product_ID === 'p1' ? [{ name: 'LED instalacija', qty: 1, unit: 'kom', price: 350, total: 350 }] : [];
        const base = p.Material_Cost + m + w * d * r + extras.reduce((s, e) => s + e.total, 0);
        const sell = priced ? base * (1 - dp / 100) : 0;
        return {
            ID: `op-${p.Product_ID}`, Offer_ID: 'of-1', Product_ID: p.Product_ID, Product_Name: p.Name, Quantity: p.Quantity,
            Included: !!priced, Material_Cost: p.Material_Cost, Margin: m, Discount_Percent: dp,
            Labor_Workers: w, Labor_Days: d, Labor_Daily_Rate: r, Extras: extras,
            Selling_Price: sell, Total_Price: sell * p.Quantity,
        } as unknown as OfferProduct;
    });
    return {
        Offer_ID: 'of-1', Organization_ID: ORG, Project_ID: 'pr-lipa', Offer_Number: 'P-2026/15-R2', Name: 'Hotel Lipa — recepcija i lobi',
        Status: status, Created_Date: '2026-12-02T09:00:00.000Z', Valid_Until: '2026-12-31', Transport_Cost: 250,
        Onsite_Assembly: true, Onsite_Discount: 300, Include_PDV: true, PDV_Rate: 17, Show_Item_Discounts: true,
        Notes: 'Plaćanje: 50 % avans, ostatak po montaži\nRok isporuke: 6 sedmica od potvrde', Total: 0, products,
    } as unknown as Offer;
}

export default function OfferEditorPreviewPage() {
    const [variant, setVariant] = useState<string | null>(null);
    useEffect(() => { setVariant(new URLSearchParams(location.search).get('v') || 'edit'); }, []);
    const [toast, setToast] = useState('');
    const isMobile = useIsMobile();

    const offer = useMemo(() => buildOffer(variant === 'locked' ? 'Poslano' : 'Nacrt'), [variant]);
    const offers = useMemo(() => [offer, { ...buildOffer('Prihvaćeno'), Offer_ID: 'of-0', Offer_Number: 'P-2026/15-R1', products: [] } as Offer], [offer]);

    // ?v=client — forma projekta s poljem „Klijent"
    const directory = useMemo(() => buildClientDirectory(PROJECTS), []);
    const [draft, setDraft] = useState<Partial<Project>>({ Name: 'Kuhinja Petrović — vikendica' });

    if (process.env.NODE_ENV === 'production') notFound();
    if (!variant) return null;

    const showToast = (message: string) => { setToast(message); setTimeout(() => setToast(''), 2600); };

    return (
        <div style={{ padding: 16, minHeight: '100vh', background: 'var(--surface)' }}>
            {(variant === 'edit' || variant === 'locked' || variant === 'list') && (
                <OffersTab
                    offers={offers}
                    projects={PROJECTS}
                    onRefresh={() => { /* maketa */ }}
                    showToast={showToast}
                    onNavigateToProject={() => showToast('Otvori u projektu (maketa)')}
                    autoEditOfferId={variant === 'list' ? null : 'of-1'}
                    loadOffer={async () => offer}
                    loadProjectInvoices={async () => []}
                />
            )}

            {variant === 'pick' && (
                <Modal isOpen onClose={() => { /* maketa */ }} title="CSV Import" size="large">
                    <div className="csv-import-project-selection" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                        <p style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>U koji projekat idu proizvodi?</p>
                        <ProjectPickList projects={PROJECTS} onPick={id => showToast(`Izabran: ${PROJECTS.find(p => p.Project_ID === id)?.Name || id}`)} />
                    </div>
                </Modal>
            )}

            {variant === 'client' && (isMobile ? (
                <MobileProjectModal
                    isOpen
                    onClose={() => { /* maketa */ }}
                    project={draft}
                    onSave={p => showToast(`Snimilo bi: ${p.Client_Name}`)}
                    clientDirectory={directory}
                />
            ) : (
                <Modal isOpen onClose={() => { /* maketa */ }} title="Novi Projekat">
                    <div className="form-group">
                        <label>Naziv projekta</label>
                        <input type="text" value={draft.Name || ''} onChange={e => setDraft({ ...draft, Name: e.target.value })} />
                    </div>
                    <div className="form-group">
                        <label htmlFor="project-client">Klijent *</label>
                        <ClientPicker
                            id="project-client"
                            value={draft.Client_Name || ''}
                            onChange={name => setDraft({ ...draft, Client_Name: name })}
                            onPick={c => setDraft({ ...draft, ...clientFieldsForProject(c, draft) })}
                            directory={directory}
                        />
                    </div>
                    <div className="form-row">
                        <div className="form-group">
                            <label>Telefon</label>
                            <input type="tel" value={draft.Client_Phone || ''} onChange={e => setDraft({ ...draft, Client_Phone: e.target.value })} />
                        </div>
                        <div className="form-group">
                            <label>Email</label>
                            <input type="email" value={draft.Client_Email || ''} onChange={e => setDraft({ ...draft, Client_Email: e.target.value })} />
                        </div>
                    </div>
                </Modal>
            ))}

            {toast && (
                <div style={{
                    position: 'fixed', bottom: 90, left: '50%', transform: 'translateX(-50%)', zIndex: 5000,
                    background: '#1d1d1f', color: '#fff', padding: '9px 16px', borderRadius: 10, fontSize: 13, maxWidth: '90vw',
                }}>{toast}</div>
            )}
        </div>
    );
}
