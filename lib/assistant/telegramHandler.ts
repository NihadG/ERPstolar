// ════════════════════════════════════════════════════════════════════
// TELEGRAM → ASISTENT
//
// Jedan update = jedna od ovih stvari:
//   /start KOD          povezivanje s ERP nalogom (kod iz Postavki)
//   /danas /otvoreno    brzi pregledi bez AI-ja
//   tekst / glas        → dnevnik (assistant_entries) → mozak → odgovor
//   proslijeđena poruka isto, ali uz „od koga i kad" (radnikov izvještaj)
//   dugme               odgovor na pitanje, ↩️ Poništi, ✅ Urađeno, ⏰ odgodi,
//                       prijedlog dana (dp:), rupa u upisu rada (gap:),
//                       provjera materijala (mc:), narudžba stigla (ordrcv:),
//                       pregled iz jutarnje poruke (jp:)
//   /prijedlog          prijedlog rada za danas na zahtjev
//
// Nepovezan Telegram korisnik ne dobija ništa osim uputstva za povezivanje.
// ════════════════════════════════════════════════════════════════════

import { setTaskStatus, taskRef } from '@/lib/server/fieldWrites';
import { receiveOrderItems, revertOrderToDraft, sendOrder } from '@/lib/server/orderWrites';
import {
    answerCallbackQuery, downloadFile, editMessageText, sendMessage, sendTyping, tg,
} from '@/lib/telegram/api';
import { sendOrderPdf } from './orderDocuments';
import { sendTablePdf } from './tableDocuments';
import { consumeDraftText, handleEmailButton, sendDraftToChat } from './emailButtons';
import { handleMailButton } from './mailButtons';
import { handleFollowButton, openMailFor } from '@/lib/server/mailFollow';
import { handleMaterialButton, sendMaterialAlerts, setOrderReceivedDaysAgo, setOrderSentDaysAgo } from './materialAlerts';
import { normalizeUpdate, type Incoming, type TgUpdate } from '@/lib/telegram/update';
import { transcribeAudio } from '@/lib/voice/transcribeServer';
import { runAssistant, runPendingAction, type AssistantTurnOutput } from './brain';
import { memoryButtonState } from './tools';
import { loadNames } from './context';
import { assistantTimezone, formatReminder, toZoned } from './datetime';
import { createProposalMessage, handleProposalButton } from './dayProposals';
import { consumeSlotText, handleSlotButton } from './slotRun';
import { shortDate } from './dayProposalText';
import { isIsoDate } from '@/lib/voice/dates';
import { buildOpenMemory, buildTodayDigest } from './digest';
import { morningView } from './morning';
import { MORNING_VIEWS, isMorningView } from './morningText';
import { snoozeUntil } from './reminders';
import { chatCardButtons, chatCardText } from './chatMessage';
import {
    addEntry, claimUpdate, consumeLinkCode, getEntry, getLinkByTelegramId,
    findEntryByReply, getSession, markEntry, noteBotMessage, recordEntryOutcome, saveSession, undoTurn, type AssistantLink, type AssistantSession,
} from './store';
import type { Task } from '@/lib/types';

const HOW_TO_LINK =
    'Zdravo! Ovaj bot je lični asistent za ERP.\n\n' +
    'Da ga povežeš s nalogom: u aplikaciji otvori Postavke → Telegram asistent → „Poveži", ' +
    'pa pošalji ovdje kod koji dobiješ (ili klikni link).';

import { isCorrection, metaFeedback, parseFeedback } from './signals';
import { parsePresenceButton } from './presenceAsk';
import { markPresence } from '@/lib/server/presence';

/** Ispravka se veže za prethodnu poruku samo ako je stigla u ovom roku. */
const CORRECTION_MINUTES = 10;
/** Napomena bez odgovora (reply) ide na zadnju poruku samo ako je svježa. */
const FEEDBACK_HOURS = 24;
const FEEDBACK_SAVED = '📝 Zabilježeno za reviziju — ovo ne izvršavam kao naredbu.';
const HELP =
    'Šta mi možeš poslati (glasom ili tekstom):\n' +
    '• „U ponedjeljak naručiti 10 baglama" → podsjetnik u ponedjeljak u 8:00\n' +
    '• „Napomeni me da kažem Ameru da povuče ogledala u kombi"\n' +
    '• „U stanu 304 imam 3 ogledala od 1 m" → bilježnica\n' +
    '• Proslijeđenu poruku radnika → ažuriram stanje\n' +
    '• Pitanje: „Gdje sve imam nemontirana ogledala?"\n' +
    '• „Naruči 5 baglama za Stan 304" → narudžba (nacrt) + PDF\n' +
    '• „Svi su prisutni", „Kerim bolovanje" → šihtarica (dnevnice kao u aplikaciji)\n' +
    '• „Amer i Kerim krojili iveral za kuhinju Čorluka, Edin kantirao — završio" → Knjiga rada\n' +
    '• „Sve za Čorluku osim vrata je gotovo" → procesi (dan zadnjeg rada iz Knjige rada)\n' +
    '• „Dokle je kuhinja Čorluka?" → stanje naloga\n' +
    '• „Pošalji mi PDF zadnje narudžbe za Begovića"\n\n' +
    'Svako jutro u 7 stiže kratka poruka s dugmadima: zadaci i napomene, neodgovoreni mailovi, narudžbe — otvoriš ono što hoćeš.\n\n' +
    'Nešto nije bilo dobro? Odgovori (reply) na moju poruku sa „loše: …" — bilježi se za reviziju bota.\n\n' +
    'Komande: /danas · /otvoreno · /prijedlog · /posta · /lose · /pomoc';

type MessageIncoming = Extract<Incoming, { type: 'message' }>;
type CallbackIncoming = Extract<Incoming, { type: 'callback' }>;

export async function handleTelegramUpdate(update: TgUpdate): Promise<void> {
    const inc = normalizeUpdate(update);
    if (inc.type === 'ignored') {
        if (inc.reason === 'unsupported' && inc.chatId && await claimUpdate(inc.updateId)) {
            await sendMessage(inc.chatId, 'Za sada primam tekst i glasovne poruke.');
        }
        return;
    }
    // Telegram ponavlja webhook kad odgovor kasni — drugi put se ništa ne radi.
    // Veza se čita usporedo: svaki krug do baze je vrijeme koje korisnik čeka.
    const [claimed, link] = await Promise.all([claimUpdate(inc.updateId), getLinkByTelegramId(inc.from.id)]);
    if (!claimed) return;

    if (inc.type === 'message' && inc.command?.name === 'start') {
        if (inc.command.arg) {
            const linked = await consumeLinkCode(inc.command.arg, { id: inc.from.id, name: inc.from.name, chatId: inc.chatId });
            await sendMessage(inc.chatId, linked
                ? `✅ Povezano! Sve što mi pošalješ ide u tvoj ERP.\n\n${HELP}`
                : '❌ Kod nije važeći ili je istekao (vrijedi 10 minuta). Napravi novi u Postavkama.');
            return;
        }
        await sendMessage(inc.chatId, link ? HELP : HOW_TO_LINK);
        return;
    }
    if (!link) {
        if (inc.type === 'callback') await answerCallbackQuery(inc.callbackId);
        await sendMessage(inc.chatId, HOW_TO_LINK);
        return;
    }

    if (inc.type === 'callback') return handleCallback(inc, link);
    if (inc.command) return handleCommand(inc, link);
    return handleMessage(inc, link);
}

async function handleCommand(inc: MessageIncoming, link: AssistantLink): Promise<void> {
    const tz = assistantTimezone();
    switch (inc.command?.name) {
        case 'danas': {
            const digest = await buildTodayDigest(link.orgId, new Date(), tz);
            await sendMessage(inc.chatId, digest || 'Za danas nema podsjetnika ni zadataka, a ništa ne kasni. 👍');
            return;
        }
        case 'posta':
        case 'pošta': {
            const list = await openMailFor(link.uid, link.orgId);
            await sendMessage(inc.chatId, list.text, list.buttons.length ? list.buttons : undefined);
            return;
        }
        case 'otvoreno':
            await sendMessage(inc.chatId, await buildOpenMemory(link.orgId, link.uid));
            return;
        case 'prijedlog': {
            const today = toZoned(new Date(), tz).date;
            const msg = await createProposalMessage(link, today, today);
            await sendMessage(inc.chatId, msg?.text || 'Nema prijedloga za danas — svi su upisani ili nema ranijeg upisa. Izdiktiraj dan porukom.', msg?.buttons);
            return;
        }
        case 'lose':
        case 'napomena': {
            const session = await getSession(inc.chatId);
            const text = inc.command?.arg?.trim() || '';
            if (!text) {
                await sendMessage(inc.chatId, 'Napiši šta nije bilo dobro: „/lose trebao si pogledati mail". Ili odgovori (reply) na moju poruku sa „loše: …".');
                return;
            }
            await saveFeedback(inc.chatId, link, session, { kind: inc.command?.name === 'lose' ? 'lose' : 'napomena', text });
            return;
        }
        default:
            await sendMessage(inc.chatId, HELP);
    }
}

/**
 * Tvoja napomena ide uz poruku bota na koju si odgovorio (reply), inače uz
 * zadnju obrađenu poruku iz zadnja 24 sata; bez ijedne — kao zaseban unos.
 * Nikad se ne izvršava kao naredba.
 */
async function saveFeedback(chatId: number, link: AssistantLink, session: AssistantSession, fb: { kind: string; text: string }, replyTo?: number): Promise<void> {
    const fresh = session.lastEntry && Date.now() - Date.parse(session.lastEntry.at) <= FEEDBACK_HOURS * 3_600_000;
    const targetId = replyTo
        ? (await findEntryByReply(link.uid, replyTo))?.Entry_ID
        : fresh ? session.lastEntry!.id : undefined;
    const saved = targetId ? await markEntry(targetId, link.uid, { feedback: fb }) : false;
    if (!saved) {
        await addEntry({
            Organization_ID: link.orgId, Owner_UID: link.uid, Channel: 'telegram', Kind: 'text', Raw_Text: fb.text,
            Signals: ['feedback'], Feedback: [{ At: new Date().toISOString(), Kind: fb.kind, Text: fb.text.slice(0, 1000) }],
        });
    }
    await sendMessage(chatId, FEEDBACK_SAVED);
}

async function handleMessage(inc: MessageIncoming, link: AssistantLink): Promise<void> {
    await sendTyping(inc.chatId);

    let text = inc.text;
    let heard = '';
    if (inc.voice) {
        const [names, file] = await Promise.all([loadNames(link.orgId), downloadFile(inc.voice.fileId)]);
        const result = await transcribeAudio({ buffer: file.buffer, mime: inc.voice.mime, names });
        if (!result.ok) {
            await sendMessage(inc.chatId, `🎙 ${result.error}`);
            return;
        }
        heard = result.text;
        text = [result.text, inc.text].filter(Boolean).join('\n');
        await sendTyping(inc.chatId);
    }

    if (await consumeDraftText(inc.chatId, link, text)) return;
    // Rečenica poslije „Novi posao" u terminu (10:30 / 14:30) ide terminu, ne modelu.
    const slot = await consumeSlotText(link, text, new Date(), assistantTimezone()).catch(e => { console.error('[slots] rečenica:', e); return null; });
    if (slot) {
        if (heard) await sendMessage(inc.chatId, `🎙 „${heard}"`);
        if (slot.messageId) await editMessageText(slot.chatId, slot.messageId, slot.text, slot.buttons);
        else await sendMessage(inc.chatId, slot.text, slot.buttons);
        return;
    }

    const session = await getSession(inc.chatId);
    // „loše: …" kao odgovor na poruku bota (ili samo s tom riječi) = napomena za reviziju, ne naredba.
    const fb = parseFeedback(text);
    if (fb && !inc.voice) {
        await saveFeedback(inc.chatId, link, session, fb, inc.replyTo?.fromBot ? inc.replyTo.messageId : undefined);
        return;
    }
    // Napomena o botu u običnoj poruci (i glasom): „zabilježi da je ovo pogrešno", „trebalo bi da AI…".
    // Ide u reviziju uz poruku na koju se odnosi; samo napomena → ništa se ne izvršava.
    const meta = metaFeedback(text);
    if (meta) {
        const replyTarget = inc.replyTo?.fromBot ? inc.replyTo.messageId : undefined;
        if (meta.pure) {
            if (heard) await sendMessage(inc.chatId, `🎙 „${heard}"`);
            await saveFeedback(inc.chatId, link, session, { kind: 'napomena', text }, replyTarget);
            return;
        }
        const fresh = session.lastEntry && Date.now() - Date.parse(session.lastEntry.at) <= FEEDBACK_HOURS * 3_600_000;
        const target = replyTarget ? (await findEntryByReply(link.uid, replyTarget))?.Entry_ID : fresh ? session.lastEntry!.id : undefined;
        if (target) await markEntry(target, link.uid, { feedback: { kind: 'napomena', text } });
    }
    // Sljedeća poruka odmah ispravlja prethodnu („ne, nije tako", isto pitanje opet) → signal na prethodnoj.
    const last = session.lastEntry;
    if (last && Date.now() - Date.parse(last.at) <= CORRECTION_MINUTES * 60_000 && isCorrection(text, last.text)) {
        await markEntry(last.id, link.uid, { signal: 'corrected' });
    }

    const [entryId] = await Promise.all([
        addEntry({
            Organization_ID: link.orgId,
            Owner_UID: link.uid,
            Channel: 'telegram',
            Kind: inc.forward ? 'forward' : inc.voice ? 'voice' : 'text',
            Raw_Text: text,
            Forward_From: inc.forward?.from,
            Forward_Date: inc.forward?.date,
            Telegram_File_ID: inc.voice?.fileId,
        }),
    ]);

    await converse(link, inc.chatId, { text, forward: inc.forward, entryId, heard, session, quoted: inc.replyTo?.text, quotedFromBot: inc.replyTo?.fromBot, metaSaved: !!meta });
}

async function converse(
    link: AssistantLink,
    chatId: number,
    input: {
        text: string; forward?: { from: string; date: string }; entryId?: string; heard?: string; session?: AssistantSession; now?: Date;
        quoted?: string; quotedFromBot?: boolean; metaSaved?: boolean;
    },
): Promise<AssistantTurnOutput> {
    const started = Date.now();
    const session = input.session || await getSession(chatId);
    const out = await runAssistant({
        orgId: link.orgId,
        uid: link.uid,
        text: input.text,
        forward: input.forward,
        ...(input.quoted ? { quoted: { text: input.quoted, fromBot: !!input.quotedFromBot } } : {}),
        ...(input.metaSaved ? { metaSaved: true } : {}),
        entryId: input.entryId,
        session,
        ...(input.now ? { now: input.now } : {}),
    });
    // Prvo odgovor korisniku, pa spremanje — sesija i dnevnik ne trebaju da ga čekaju.
    const prefix = input.heard ? `🎙 „${input.heard}"\n\n` : '';
    await deliver(link, chatId, out, input.entryId, prefix, input.text);
    console.log(`[assistant] odgovor za ${Date.now() - started} ms`);
    return out;
}

/** Odgovor u Telegram, pa sesija, dnevnik, PDF-ovi i kapije materijala — isto za poruku i za dugme. */
async function deliver(link: AssistantLink, chatId: number, out: AssistantTurnOutput, entryId: string | undefined, prefix = '', userText = ''): Promise<void> {
    const sent = await sendMessage(chatId, prefix + out.reply, out.buttons);
    await Promise.all([
        // Zadnja poruka u sesiji: ispravka u sljedećoj i /lose idu na nju.
        saveSession(chatId, entryId ? { ...out.session, lastEntry: { id: entryId, at: new Date().toISOString(), text: userText.slice(0, 500) } } : out.session),
        entryId
            ? recordEntryOutcome(entryId, {
                outcome: out.outcome || (out.changed ? 'written' : 'answer'), reply: out.reply, changes: out.changes || [],
                taskIds: out.created.taskIds, memoryIds: Array.from(new Set(out.created.memoryIds)), toolCalls: out.toolCalls, usage: out.usage,
                signals: out.signals, replyMessageId: sent?.message_id,
            })
            : Promise.resolve(),
        ...(out.emailDrafts || []).map(async draftId => {
            try {
                await sendDraftToChat(chatId, link, draftId);
            } catch (e) {
                console.error('[assistant] nacrt maila pao:', e);
                await sendMessage(chatId, '✉️ Nacrt maila je napravljen, ali ga ne mogu prikazati. Pošalji narudžbu iz ERP-a: Narudžbe → Pošalji emailom.');
            }
        }),
        ...(out.chatCards || []).map(card =>
            sendMessage(chatId, chatCardText(card.message), chatCardButtons(card.message, card.taskId))
                .catch(e => console.error('[assistant] kartica poruke pala:', e))),
        ...(out.documents || []).map(async doc => {
            try {
                await sendOrderPdf(chatId, link.orgId, doc.orderId, doc.draft);
            } catch (e) {
                console.error('[assistant] PDF narudžbe pao:', e);
                await sendMessage(chatId, '📄 Narudžba je sačuvana, ali PDF nije uspio. Otvori je u ERP-u → Narudžbe.');
            }
        }),
        ...(out.tables || []).map(async table => {
            try {
                await sendTablePdf(chatId, link.orgId, table, assistantTimezone());
            } catch (e) {
                console.error('[assistant] PDF tabele pao:', e);
                await sendMessage(chatId, '📄 Tabelu nisam uspio napraviti kao PDF — pokušaj ponovo za minut.');
            }
        }),
    ]);
    // Upisan rad može pomjeriti nalog do kapije (počelo okivanje, a ručke nisu stigle).
    if (out.changed) {
        await sendMaterialAlerts(new Date(), assistantTimezone(), { orgId: link.orgId })
            .catch(e => console.error('[assistant] kapije materijala:', e));
    }
}

async function handleCallback(inc: CallbackIncoming, link: AssistantLink): Promise<void> {
    const [kind, arg, extra] = inc.data.split(':');
    const tz = assistantTimezone();

    if (kind === 'opt') {
        const session = await getSession(inc.chatId);
        const answer = session.pending?.options[Number(arg)];
        if (!answer) {
            await answerCallbackQuery(inc.callbackId, 'Pitanje je isteklo — napiši odgovor porukom.');
            return;
        }
        await answerCallbackQuery(inc.callbackId);
        await editMessageText(inc.chatId, inc.messageId, `${inc.messageText}\n→ ${answer}`);
        await sendTyping(inc.chatId);
        await converse(link, inc.chatId, { text: answer, entryId: session.pending?.entryId });
        return;
    }

    // ERP-ovo pitanje (nalog, proces, materijal): izbor završava upis bez modela.
    if (kind === 'act') {
        const session = await getSession(inc.chatId);
        const answer = session.pending?.action ? session.pending.options[Number(arg)] : undefined;
        if (!answer) {
            await answerCallbackQuery(inc.callbackId, 'Pitanje je isteklo — napiši odgovor porukom.');
            return;
        }
        await answerCallbackQuery(inc.callbackId);
        // Ostala dugmad pitanja nestaju; ↩️ Poništi za ono što je već upisano ostaje.
        await editMessageText(inc.chatId, inc.messageId, `${inc.messageText}\n→ ${answer}`, inc.buttons?.filter(row => row.every(b => !b.data.startsWith('act:'))));
        await sendTyping(inc.chatId);
        const out = await runPendingAction({ orgId: link.orgId, uid: link.uid, session, choice: Number(arg) });
        await deliver(link, inc.chatId, out, session.pending?.entryId);
        return;
    }

    // „Kad je naručeno?" / „Kad je stiglo?" uz prijem: datumi za rok isporuke dobavljača.
    if (kind === 'ordd' || kind === 'rcvd') {
        const days = Number(extra);
        if (!Number.isFinite(days) || days < 0 || days > 120) {
            await answerCallbackQuery(inc.callbackId);
            return;
        }
        const ok = kind === 'ordd'
            ? await setOrderSentDaysAgo(link.orgId, arg, days, tz)
            : await setOrderReceivedDaysAgo(link.orgId, arg, days, tz);
        await answerCallbackQuery(inc.callbackId, ok ? 'Zabilježeno' : 'Narudžba više ne postoji.');
        if (ok) await editMessageText(inc.chatId, inc.messageId, inc.messageText, inc.buttons?.filter(row => !row.some(b => b.data === inc.data)));
        return;
    }

    // Stanje stavke bilježnice jednim dodirom — bez modela, bez tokena.
    // „Bez prisustva, a nisu spomenuti": jedan dodir = prisustvo tog dana, bez modela i bez
    // knjiženja naloga (na čemu je radio korisnik kaže porukom).
    if (kind === 'pres') {
        const p = parsePresenceButton(inc.data);
        if (!p) { await answerCallbackQuery(inc.callbackId); return; }
        const [row] = await markPresence(link.orgId, { workerIds: [p.workerId], status: p.status, date: p.date, book: false });
        if (!row) { await answerCallbackQuery(inc.callbackId, 'Radnik više nije aktivan.'); return; }
        const line = `${row.worker}: ${p.status.toLowerCase()}${p.status === 'Prisutan' ? ' — reci na čemu je radio' : ''}`;
        await answerCallbackQuery(inc.callbackId, 'Upisano');
        await editMessageText(inc.chatId, inc.messageId, `${inc.messageText}\n→ ${line}`, inc.buttons?.filter(r => !r.some(b => b.data.startsWith(`pres:${p.workerId}:`))));
        await noteBotMessage(inc.chatId, 'prisustvo dugmetom', `${line} (${p.date})`);
        return;
    }

    if (kind === 'mem') {
        const result = await memoryButtonState(link.orgId, link.uid, arg, extra === 'f' ? 'fali' : 'postavljeno');
        await answerCallbackQuery(inc.callbackId, result.ok ? 'Sačuvano' : result.error);
        if (result.ok) await editMessageText(inc.chatId, inc.messageId, `${inc.messageText}\n→ ${result.line}`, inc.buttons?.filter(row => row.every(b => b.data !== inc.data)));
        return;
    }

    // „Pokušaj ponovo": ista poruka iz dnevnika, obrađena iznova (nije upisano / AI nije radio).
    if (kind === 'retry') {
        const entry = await getEntry(arg);
        if (!entry || entry.Owner_UID !== link.uid || entry.Organization_ID !== link.orgId) {
            await answerCallbackQuery(inc.callbackId, 'Poruka više ne postoji.');
            return;
        }
        if (entry.Outcome === 'written') {
            await answerCallbackQuery(inc.callbackId, 'Ova poruka je već upisana.');
            return;
        }
        await answerCallbackQuery(inc.callbackId, 'Obrađujem ponovo…');
        await tg('editMessageReplyMarkup', { chat_id: inc.chatId, message_id: inc.messageId, reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
        await sendTyping(inc.chatId);
        await reprocessEntry(link, entry.Entry_ID);
        return;
    }

    if (kind === 'undo') {
        const undone = await undoTurn(arg, link.uid);
        await answerCallbackQuery(inc.callbackId, undone.length ? 'Poništeno' : 'Već poništeno');
        if (undone.length) {
            const entry = await findEntryByReply(link.uid, inc.messageId);
            if (entry) await markEntry(entry.Entry_ID, link.uid, { signal: 'undone' });
        }
        if (undone.length) await editMessageText(inc.chatId, inc.messageId, `${inc.messageText}\n\n↩️ Poništeno: ${undone.join(', ')}`);
        return;
    }

    if (kind === 'dp') {
        const reply = await handleProposalButton(link, arg, extra, inc.data.split(':')[3] || '', toZoned(new Date(), tz).date);
        await answerCallbackQuery(inc.callbackId, reply?.toast);
        if (reply?.text) await editMessageText(inc.chatId, inc.messageId, reply.text, reply.buttons);
        return;
    }

    if (kind === 'gap') {
        const today = toZoned(new Date(), tz).date;
        if (!isIsoDate(arg) || arg > today) {
            await answerCallbackQuery(inc.callbackId, 'Nepoznat dan.');
            return;
        }
        await answerCallbackQuery(inc.callbackId);
        const msg = await createProposalMessage(link, arg, today);
        await sendMessage(inc.chatId, msg?.text || `Za ${shortDate(arg)} nema prijedloga — nijedan radnik nema raniji upis. Izdiktiraj taj dan porukom.`, msg?.buttons);
        return;
    }

    // Jutarnja poruka: dodir otvara jedan pregled kao novu poruku (stanje sada, bez modela);
    // dugmad jutarnje poruke ostaju, pa se može otvoriti i drugi.
    if (kind === 'jp') {
        await answerCallbackQuery(inc.callbackId);
        if (!isMorningView(arg)) return;
        const now = new Date();
        for (const v of await morningView(link, arg, now, tz)) {
            await sendMessage(inc.chatId, v.text, v.buttons);
            await noteBotMessage(inc.chatId, `jutarnji pregled · ${MORNING_VIEWS[arg]}`, v.text, now);
        }
        return;
    }

    if (kind === 'mf') {
        await handleFollowButton(inc, link, arg, extra || '');
        return;
    }

    if (kind === 'mx') {
        const res = await handleMailButton(inc, link, arg, extra || '');
        // Tekst maila ide botu kao proslijeđena poruka — isto razumijevanje kao za proslijeđen Telegram.
        if (res.forward) await converse(link, inc.chatId, { text: res.forward.text, forward: { from: res.forward.from, date: res.forward.date } });
        return;
    }

    if (kind === 'em') {
        await handleEmailButton(inc, link, arg, extra || '');
        return;
    }

    if (kind === 'ordback') {
        // Narudžba poslana mailom greškom: Poslano → Nacrt (materijali više nisu naručeni).
        const result = await revertOrderToDraft(link.orgId, arg);
        await answerCallbackQuery(inc.callbackId, result.ok ? 'Vraćeno u nacrt' : result.error.slice(0, 190));
        if (result.ok) {
            await editMessageText(inc.chatId, inc.messageId, `${inc.messageText}\n↩️ Narudžba ${result.orderNumber} je vraćena u nacrt — materijali više nisu naručeni. Ako treba, javi dobavljaču da je zanemari.`, []);
        }
        return;
    }

    if (kind === 'ordsent') {
        const result = await sendOrder(link.orgId, arg);
        await answerCallbackQuery(inc.callbackId, result.ok ? 'Narudžba je poslana' : result.error);
        await tg('editMessageReplyMarkup', { chat_id: inc.chatId, message_id: inc.messageId, reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
        if (result.ok) {
            await sendMessage(inc.chatId, `📤 Narudžba ${result.orderNumber} je poslana — materijali se sad vode kao naručeni.`,
                [[{ text: '📦 Stiglo sve', data: `ordrcv:${arg}` }]]);
        }
        return;
    }

    if (kind === 'ordrcv') {
        const result = await receiveOrderItems(link.orgId, arg, 'all');
        await answerCallbackQuery(inc.callbackId, result.ok ? 'Primljeno' : result.error);
        await tg('editMessageReplyMarkup', { chat_id: inc.chatId, message_id: inc.messageId, reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
        if (result.ok) {
            await sendMessage(inc.chatId, `📦 Narudžba ${result.orderNumber} je stigla${result.detail ? ` (${result.detail})` : ''} — materijali su na stanju.`);
        }
        return;
    }

    // Provjera materijala (kapije): označavanje, potvrda, narudžba — bez modela.
    if (kind === 'mc') {
        const reply = await handleMaterialButton(link, arg, extra, inc.data.split(':')[3] || '', tz);
        await answerCallbackQuery(inc.callbackId, reply.toast);
        if (reply.text) await editMessageText(inc.chatId, inc.messageId, reply.text, reply.buttons);
        return;
    }

    // Termin (10:30 / 14:30): spisak se mijenja na istoj poruci — bez modela.
    if (kind === 'sl') {
        const out = await handleSlotButton(link, arg, extra, new Date(), tz, inc.data.split(':')[3]);
        await answerCallbackQuery(inc.callbackId, out.toast);
        if (out.text) await editMessageText(inc.chatId, inc.messageId, out.text, out.buttons);
        if (out.extra) await sendMessage(inc.chatId, out.extra.text, out.extra.buttons);
        return;
    }

    if (kind === 'done' || kind === 'snz' || kind === 'rpoff') {
        let ref;
        try {
            ref = await taskRef(link.orgId, arg);
        } catch {
            await answerCallbackQuery(inc.callbackId, 'Zadatak više ne postoji.');
            return;
        }
        const task = (await ref.get()).data() as Task;
        if (kind === 'rpoff') {
            // Gasi raspored; zadatak ostaje (vidi se u Zadacima), bez daljih podsjetnika.
            await ref.update({ Reminder_Repeat: null, Reminder_Pending: false });
            await answerCallbackQuery(inc.callbackId, 'Više se ne ponavlja');
            await editMessageText(inc.chatId, inc.messageId, `${inc.messageText}\n\n🔕 Više se ne ponavlja`);
            return;
        }
        // Ponavljajući: „Urađeno" vrijedi za danas — raspored ostaje, sljedeći termin je već zakazan.
        if (kind === 'done' && task.Reminder_Repeat) {
            const next = task.Reminder_Pending && task.Reminder_At ? formatReminder(task.Reminder_At, tz) : null;
            await answerCallbackQuery(inc.callbackId, 'Označeno za danas');
            await editMessageText(inc.chatId, inc.messageId, `✅ Urađeno: ${task.Title}${next ? `\n🔁 Sljedeći put: ${next}` : ''}`);
            return;
        }
        if (kind === 'done') {
            await setTaskStatus(link.orgId, arg, true);
            await answerCallbackQuery(inc.callbackId, task.Chat_Message ? 'Označeno kao poslano' : 'Označeno kao urađeno');
            // Kartica poruke ostaje čitljiva (tekst), bez dugmadi.
            await editMessageText(inc.chatId, inc.messageId, task.Chat_Message ? `${inc.messageText}\n\n✅ Poslano` : `✅ Urađeno: ${task.Title}`);
            return;
        }
        const until = snoozeUntil(extra, new Date(), tz);
        await ref.update({ Reminder_At: until.toISOString(), Reminder_Pending: true });
        const label = formatReminder(until.toISOString(), tz);
        await answerCallbackQuery(inc.callbackId, `Podsjetiću te ${label}`);
        await editMessageText(inc.chatId, inc.messageId, `⏰ ${task.Title}\n→ odgođeno za ${label}`);
        return;
    }

    await answerCallbackQuery(inc.callbackId);
}

/**
 * Ponovna obrada poruke iz dnevnika (dugme „Pokušaj ponovo" ili ERP → Poruke botu).
 * Tumači se kao da je rečena tada (datum poruke), a odgovor stiže na Telegram
 * s ↩️ Poništi, kao i svaki drugi upis.
 */
export async function reprocessEntry(link: AssistantLink, entryId: string): Promise<{ ok: true; outcome: string; reply: string } | { ok: false; error: string }> {
    const entry = await getEntry(entryId);
    if (!entry || entry.Owner_UID !== link.uid || entry.Organization_ID !== link.orgId) return { ok: false, error: 'Poruka ne postoji.' };
    if (entry.Outcome === 'written') return { ok: false, error: 'Ova poruka je već upisana.' };
    await markEntry(entry.Entry_ID, link.uid, { signal: 'reprocessed' });
    const out = await converse(link, link.chatId, {
        text: entry.Raw_Text, entryId: entry.Entry_ID, now: new Date(entry.Created_At),
        ...(entry.Forward_From && entry.Forward_Date ? { forward: { from: entry.Forward_From, date: entry.Forward_Date } } : {}),
    });
    return { ok: true, outcome: out.outcome || 'answer', reply: out.reply };
}
