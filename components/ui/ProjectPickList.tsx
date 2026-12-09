'use client';

// ════════════════════════════════════════════════════════════════════
// IZBOR PROJEKTA ZA UVOZ (CSV i AI import proizvoda)
//
// Ranije je lista pokazivala samo ime klijenta — a isti klijent ima više
// projekata, pa se moralo nagađati. Svaki red sada nosi NAZIV projekta,
// ispod klijenta, broj proizvoda i adresu, a desno status. Pretraga ide
// po nazivu, klijentu i adresi (bez kvačica, bilo kojim redom riječi).
// Arhivirani projekti su skriveni dok se ne uključe.
// ════════════════════════════════════════════════════════════════════

import { useMemo, useState } from 'react';
import type { Project } from '@/lib/types';
import { searchScore, searchTokens } from '@/lib/searchMatch';
import './ProjectPickList.css';

interface ProjectPickListProps {
    projects: Project[];
    onPick: (projectId: string) => void;
}

function productCount(n: number): string {
    if (n === 0) return 'bez proizvoda';
    const mod10 = n % 10, mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return `${n} proizvod`;
    return `${n} proizvoda`;
}

export default function ProjectPickList({ projects, onPick }: ProjectPickListProps) {
    const [query, setQuery] = useState('');
    const [showHidden, setShowHidden] = useState(false);

    const hiddenCount = useMemo(() => projects.filter(p => p.Hidden).length, [projects]);

    const rows = useMemo(() => {
        const tokens = searchTokens(query);
        return projects
            .filter(p => showHidden || !p.Hidden)
            .map(p => ({ p, score: searchScore(tokens, p.Name || p.Client_Name, p.Client_Name, p.Address) }))
            .filter(x => x.score > 0)
            .sort((a, b) => tokens.length
                ? b.score - a.score
                : (b.p.Created_Date || '').localeCompare(a.p.Created_Date || ''))
            .map(x => x.p);
    }, [projects, query, showHidden]);

    return (
        <div className="ppl">
            <div className="ppl-search">
                <span className="material-icons-round" aria-hidden="true">search</span>
                <input
                    type="text"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder="Traži po nazivu projekta, klijentu ili adresi"
                    autoFocus
                />
            </div>

            <div className="ppl-list" role="listbox" aria-label="Projekti">
                {rows.length === 0 ? (
                    <div className="ppl-empty">Nijedan projekat ne odgovara pretrazi.</div>
                ) : rows.map(p => {
                    const title = p.Name || p.Client_Name || 'Projekat bez naziva';
                    const meta = [
                        p.Name ? p.Client_Name : '',
                        productCount((p.products || []).length),
                        p.Address || '',
                    ].filter(Boolean).join(' · ');
                    return (
                        <button
                            key={p.Project_ID}
                            type="button"
                            role="option"
                            aria-selected={false}
                            className="ppl-row"
                            onClick={() => onPick(p.Project_ID)}
                        >
                            <span className="ppl-row-text">
                                <span className="ppl-row-title">{title}</span>
                                <span className="ppl-row-meta">{meta}</span>
                            </span>
                            <span className="ppl-row-side">
                                {p.Hidden ? 'Arhiviran' : (p.Status || 'Nacrt')}
                            </span>
                            <span className="material-icons-round ppl-row-chevron" aria-hidden="true">chevron_right</span>
                        </button>
                    );
                })}
            </div>

            {hiddenCount > 0 && (
                <label className="ppl-hidden-toggle">
                    <input type="checkbox" checked={showHidden} onChange={e => setShowHidden(e.target.checked)} />
                    Prikaži i arhivirane ({hiddenCount})
                </label>
            )}
        </div>
    );
}
