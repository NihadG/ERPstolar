'use client';

// ════════════════════════════════════════════════════════════════════
// POLJE „KLIJENT" — kucaj ili izaberi postojećeg
//
// Dok se kuca, ispod polja se nude postojeći klijenti iz imenika
// (lib/clients.ts). Izbor popunjava i telefon, email, tip i JIB/PDV.
// Ispod polja je uvijek jedan red stanja:
//   • „Postojeći klijent · 3 projekta"            — ime je već u imeniku,
//   • „Već postoji kao „Ivan Petrović" — Koristi" — isti klijent, drugi zapis,
//   • „Novi klijent"                               — ime još ne postoji.
// ════════════════════════════════════════════════════════════════════

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ClientRecord } from '@/lib/clients';
import { findSameClient, projectCountLabel, searchClients } from '@/lib/clients';
import { highlightRanges, searchTokens } from '@/lib/searchMatch';
import './ClientPicker.css';

interface ClientPickerProps {
    value: string;
    onChange: (name: string) => void;
    /** Izabran postojeći klijent — roditelj popunjava ostala polja. */
    onPick: (client: ClientRecord) => void;
    directory: ClientRecord[];
    placeholder?: string;
    /** Veća polja za prst (telefon). */
    touch?: boolean;
    autoFocus?: boolean;
    id?: string;
}

function Hit({ text, tokens }: { text: string; tokens: string[] }) {
    const ranges = highlightRanges(text, tokens);
    if (ranges.length === 0) return <>{text}</>;
    const out: React.ReactNode[] = [];
    let at = 0;
    ranges.forEach(([s, e], i) => {
        if (s > at) out.push(text.slice(at, s));
        out.push(<mark key={i}>{text.slice(s, e)}</mark>);
        at = e;
    });
    if (at < text.length) out.push(text.slice(at));
    return <>{out}</>;
}

function subline(c: ClientRecord): string {
    const parts = [projectCountLabel(c.projectCount)];
    if (c.projectNames[0]) parts.push(c.projectNames.slice(0, 2).join(', '));
    else if (c.phone) parts.push(c.phone);
    if (c.type === 'pravno') parts.push('pravno lice');
    return parts.join(' · ');
}

export default function ClientPicker({ value, onChange, onPick, directory, placeholder = 'Ime i prezime ili naziv firme', touch, autoFocus, id }: ClientPickerProps) {
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const wrapRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLUListElement>(null);

    const tokens = useMemo(() => searchTokens(value), [value]);
    const suggestions = useMemo(() => searchClients(value, directory, 8), [value, directory]);
    const same = useMemo(() => findSameClient(value, directory), [value, directory]);
    const exact = !!same && same.name === value.trim().replace(/\s+/g, ' ');
    // Kad je upisano tačno ime postojećeg klijenta i to je jedini pogodak, lista ne treba.
    const showList = open && suggestions.length > 0 && !(exact && suggestions.length === 1);

    useEffect(() => { setActive(0); }, [value]);

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => {
            if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open]);

    useEffect(() => {
        const el = listRef.current?.children[active] as HTMLElement | undefined;
        el?.scrollIntoView({ block: 'nearest' });
    }, [active]);

    function pick(c: ClientRecord) {
        onPick(c);
        setOpen(false);
    }

    function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
        if (!showList) {
            if (e.key === 'ArrowDown' && suggestions.length) { setOpen(true); e.preventDefault(); }
            return;
        }
        if (e.key === 'ArrowDown') { setActive(i => Math.min(i + 1, suggestions.length - 1)); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { setActive(i => Math.max(i - 1, 0)); e.preventDefault(); }
        else if (e.key === 'Enter') { pick(suggestions[active]); e.preventDefault(); }
        else if (e.key === 'Escape') { setOpen(false); e.stopPropagation(); }
    }

    const listId = id ? `${id}-list` : undefined;

    return (
        <div className={`cpk${touch ? ' cpk-touch' : ''}`} ref={wrapRef}>
            <div className="cpk-field">
                <span className="material-icons-round cpk-icon" aria-hidden="true">person_search</span>
                <input
                    id={id}
                    type="text"
                    className="cpk-input"
                    value={value}
                    placeholder={placeholder}
                    autoComplete="off"
                    autoFocus={autoFocus}
                    role="combobox"
                    aria-expanded={showList}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    onChange={e => { onChange(e.target.value); setOpen(true); }}
                    onFocus={() => setOpen(true)}
                    onKeyDown={onKeyDown}
                />
                {value && (
                    <button type="button" className="cpk-clear" aria-label="Obriši" onClick={() => { onChange(''); setOpen(true); }}>
                        <span className="material-icons-round">close</span>
                    </button>
                )}
            </div>

            {showList && (
                <ul className="cpk-list" role="listbox" id={listId} ref={listRef}>
                    {!value.trim() && <li className="cpk-list-head" aria-hidden="true">Nedavni klijenti</li>}
                    {suggestions.map((c, i) => (
                        <li
                            key={c.key}
                            role="option"
                            aria-selected={i === active}
                            className={`cpk-option${i === active ? ' is-active' : ''}`}
                            onMouseEnter={() => setActive(i)}
                            onMouseDown={e => { e.preventDefault(); pick(c); }}
                        >
                            <span className="cpk-avatar" aria-hidden="true">{c.name.charAt(0).toUpperCase()}</span>
                            <span className="cpk-option-text">
                                <span className="cpk-option-name"><Hit text={c.name} tokens={tokens} /></span>
                                <span className="cpk-option-sub">{subline(c)}</span>
                            </span>
                        </li>
                    ))}
                </ul>
            )}

            {value.trim() && (
                <div className="cpk-status" aria-live="polite">
                    {exact && same ? (
                        <span className="cpk-status-known">
                            <span className="material-icons-round" aria-hidden="true">check_circle</span>
                            Postojeći klijent · {projectCountLabel(same.projectCount)}
                        </span>
                    ) : same ? (
                        <span className="cpk-status-dupe">
                            <span className="material-icons-round" aria-hidden="true">info</span>
                            Već postoji kao „{same.name}“ · {projectCountLabel(same.projectCount)}
                            <button type="button" onClick={() => pick(same)}>Koristi</button>
                        </span>
                    ) : (
                        <span className="cpk-status-new">Novi klijent</span>
                    )}
                </div>
            )}
        </div>
    );
}
