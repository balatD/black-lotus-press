import { randomUUID } from "node:crypto";
import { findListCards } from "../clients/scryfall.js";
import { findYgoCards, searchYgoArtworks } from "../clients/ygoprodeck.js";
import { findTcgdexSet, searchTcgdexCards, type TcgdexCard, tcgdexSetCards } from "../clients/tcgdex.js";
import { lorcanaName, searchLorcanaPrintings } from "../clients/lorcast.js";
import { findOnePieceCards, onePieceName } from "../clients/optcg.js";
import { findSorceryImage, getSorceryDeck, searchSorceryPrintings, type SorceryDeckEntry } from "../clients/sorcery.js";
import { type DeckConfig, DeckData, type ListTcg, type OnProgress, type OrderCard, POKEMON_LANGUAGES, type TcgCard, tcgCardKey } from "../model.js";
import type { DeckBoard, DeckEntry } from "../decks.js";

export interface YgoEntry {
    board: DeckData;
    passcode: number;
    quantity: number;
}

export interface PtcglEntry {
    quantity: number;
    name: string;
    set: string;
    number: string;
}

// The lines of a list that are no card; they are shown, so a typo does not go unnoticed.
interface Parsed<Entry> {
    entries: Entry[];
    unknown: string[];
}

const YDK_SECTIONS: Record<string, DeckData> = { '#main': DeckData.MainBoard, '#extra': DeckData.Extra, '!side': DeckData.SideBoard };

// A .ydk file, with one passcode per copy, or a ydke:// link as EDOPro and Dueling Nexus share decks.
export function parseYgoList(text: string): Parsed<YgoEntry> {
    const entries: YgoEntry[] = [];
    const add = (board: DeckData, passcode: number) => {
        const entry = entries.find(existing => existing.board === board && existing.passcode === passcode);
        if (entry) entry.quantity++;
        else entries.push({ board, passcode, quantity: 1 });
    };

    const trimmed = text.trim();
    if (trimmed.startsWith('ydke://')) {
        const sections = trimmed.slice('ydke://'.length).split('!').slice(0, 3).map(part => Buffer.from(part, 'base64'));
        if (sections.some(bytes => bytes.length % 4 !== 0)) return { entries: [], unknown: [trimmed] };
        sections.forEach((bytes, index) => {
            for (let offset = 0; offset < bytes.length; offset += 4) add([DeckData.MainBoard, DeckData.Extra, DeckData.SideBoard][index]!, bytes.readUInt32LE(offset));
        });
        return { entries, unknown: [] };
    }

    const unknown: string[] = [];
    let board = DeckData.MainBoard;
    for (const line of trimmed.split(/\r?\n/).map(line => line.trim())) {
        if (YDK_SECTIONS[line]) board = YDK_SECTIONS[line];
        else if (/^\d+$/.test(line)) add(board, Number(line));
        else if (line !== '' && !line.startsWith('#')) unknown.push(line);
    }
    return { entries, unknown };
}

// The basic energies are in the Scarlet & Violet energy set in this order; exports name them in several ways.
const ENERGIES = ['Grass', 'Fire', 'Water', 'Lightning', 'Psychic', 'Fighting', 'Darkness', 'Metal'];
const ENERGY_SYMBOLS = 'GRWLPFDM';

function basicEnergy(name: string) {
    const match = name.match(/^(?:Basic\s+)?(?:\{([GRWLPFDM])\}|(Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal))\s+Energy$/i);
    if (!match) return undefined;
    const index = match[1] ? ENERGY_SYMBOLS.indexOf(match[1].toUpperCase()) : ENERGIES.findIndex(type => type.toLowerCase() === match[2]!.toLowerCase());
    return { name: `${ENERGIES[index]} Energy`, number: String(index + 1) };
}

// The export of Pokémon TCG Live and Limitless: "4 Charizard ex OBF 125". Its section totals count different cards, not copies, so they are skipped.
export function parsePtcgl(text: string): Parsed<PtcglEntry> {
    const entries: PtcglEntry[] = [];
    const unknown: string[] = [];
    for (const line of text.split(/\r?\n/).map(line => line.trim())) {
        if (line === '' || /^(Pokémon|Pokemon|Trainer|Energy|Total Cards)\s*:/i.test(line)) continue;

        const counted = line.match(/^(\d+)\s+(.+)$/);
        const card = counted?.[2]!.match(/^(.+?)\s+([A-Z][A-Z0-9-]*)\s+(\w*\d\w*)$/);
        const energy = counted && basicEnergy(card ? card[1]! : counted[2]!);
        if (!counted || (!card && !energy)) {
            unknown.push(line);
            continue;
        }

        const quantity = Number(counted[1]);
        const entry = energy
            ? { quantity, name: energy.name, set: card?.[2] ?? 'SVE', number: card?.[3] ?? energy.number }
            : { quantity, name: card![1]!, set: card![2]!, number: card![3]! };
        const existing = entries.find(other => other.set === entry.set && other.number === entry.number);
        if (existing) existing.quantity += quantity;
        else entries.push(entry);
    }
    return { entries, unknown };
}

// A line of a Lorcana list as Dreamborn and Inkdecks export them, like "4 Elsa - Snow Queen", or of a One Piece list
// as OPTCGSim and Limitless export them, like "4xOP01-016"; the same card on several lines adds up.
export interface CountedEntry {
    quantity: number;
    name: string;
}

function parseCounted(text: string, line: RegExp, key: (name: string) => string): Parsed<CountedEntry> {
    const entries: CountedEntry[] = [];
    const unknown: string[] = [];
    for (const row of text.split(/\r?\n/).map(row => row.trim())) {
        if (row === '' || row.startsWith('#') || row.startsWith('//')) continue;
        const match = row.match(line);
        if (!match) {
            unknown.push(row);
            continue;
        }
        const entry = { quantity: Number(match[1]), name: key(match[2]!.trim()) };
        const existing = entries.find(other => other.name.toLowerCase() === entry.name.toLowerCase());
        if (existing) existing.quantity += entry.quantity;
        else entries.push(entry);
    }
    return { entries, unknown };
}

export function parseLorcanaList(text: string): Parsed<CountedEntry> {
    return parseCounted(text, /^(\d+)\s*x?\s+(.+)$/i, name => name);
}

// The id is the card's, like OP01-016, ST01-001, EB01-003 or P-001; a name after it is left out.
export function parseOnePieceList(text: string): Parsed<CountedEntry> {
    return parseCounted(text, /^(\d+)\s*x?\s*([A-Z]+\d*-\d{3})\b/i, id => id.toUpperCase());
}

// A line of a Magic list as Moxfield, Archidekt, Arena and MTGO export them, like "4x Lightning Bolt (2X2) 117 *F*".
export interface MagicEntry {
    quantity: number;
    name: string;
    set?: string;
    number?: string;
    foil: boolean;
    board: DeckBoard;
}

const MAGIC_SECTIONS: [RegExp, DeckBoard][] = [
    [/^commanders?$/, 'commanders'], [/^companions?$/, 'companions'], [/^(deck|main|main ?board)$/, DeckData.MainBoard],
    [/^(side|side ?board)$/, DeckData.SideBoard], [/^(maybe|maybe ?board|considering)$/, DeckData.Considering], [/^tokens?$/, DeckData.Tokens]
];

// "Sideboard", "SIDEBOARD:", "// Sideboard" or "Sideboard (15)".
function magicSection(line: string) {
    const name = line.replace(/^\/\/\s*/, '').replace(/\s*\(?\d+\)?\s*$/, '').replace(/:$/, '').trim().toLowerCase();
    return MAGIC_SECTIONS.find(([pattern]) => pattern.test(name))?.[1];
}

// Lists without headings have the sideboard after a blank line, as MTGO exports them. A line without a count is one copy.
export function parseMagicList(text: string): Parsed<MagicEntry> {
    const lines = text.split(/\r?\n/).map(line => line.trim());
    const headed = lines.some(line => magicSection(line) !== undefined);
    const entries: MagicEntry[] = [];
    const unknown: string[] = [];
    let board: DeckBoard = DeckData.MainBoard;
    for (const line of lines) {
        const section = magicSection(line);
        if (section) {
            board = section;
            continue;
        }
        if (line === '') {
            if (!headed && board === DeckData.MainBoard && entries.length > 0) board = DeckData.SideBoard;
            continue;
        }
        // Comments, and the name and description of Arena decks.
        if (/^(#|\/\/|about$|name\s)/i.test(line)) continue;

        let rest = line.replace(/\s+\^[^^]*\^/g, '').replace(/\s+\[[^\]]*\]/g, '').replace(/\s+#.*$/, '');
        const foil = /\s\*[FE]\*/.test(rest);
        rest = rest.replace(/\s+\*[FE]\*/g, '').trim();
        const counted = rest.match(/^(\d+)\s*x?\s+(.+)$/i);
        const quantity = counted ? Number(counted[1]) : 1;
        rest = counted ? counted[2]! : rest;
        const printing = rest.match(/^(.+?)\s+\(([A-Za-z0-9]{2,8})\)(?:\s+(\S+))?$/);
        const name = (printing ? printing[1]! : rest).replace(/\s*\/\/\/?\s*/g, ' // ').trim();
        if (!/\p{L}/u.test(name) || quantity === 0) {
            unknown.push(line);
            continue;
        }

        const entry: MagicEntry = { quantity, name, ...(printing ? { set: printing[2]!.toLowerCase() } : {}), ...(printing?.[3] ? { number: printing[3] } : {}), foil, board };
        const existing = entries.find(other => other.board === entry.board && other.name.toLowerCase() === entry.name.toLowerCase()
            && other.set === entry.set && other.number === entry.number && other.foil === entry.foil);
        if (existing) existing.quantity += quantity;
        else entries.push(entry);
    }
    return { entries, unknown };
}

// A pasted list as cards for a deck built in an order, and notes on the lines and cards it could not use. A deck built in an order prints everything, so it leaves out the maybeboard.
export async function resolveDeckList(text: string, onProgress?: OnProgress, signal?: AbortSignal): Promise<{ entries: DeckEntry[], notes: string[] }> {
    const parsed = parseMagicList(text);
    const entries = parsed.entries.filter(entry => entry.board !== DeckData.Considering);
    const maybe = parsed.entries.length - entries.length;
    let done = 0;
    const cards = await findListCards(entries, entry => {
        // Lookups already under way still finish after a cancel, but must not report into the next job.
        if (!signal?.aborted) onProgress?.({ type: 'progress', done: ++done, total: entries.length, message: `Looking up ${entry.name} on Scryfall` });
    });
    signal?.throwIfAborted();

    const found: DeckEntry[] = [];
    const notes = parsed.unknown.map(line => `The line "${line}" is no card.`);
    if (maybe > 0) notes.push(`Left out the ${maybe === 1 ? 'card' : `${maybe} cards`} of the maybeboard.`);
    entries.forEach((entry, index) => {
        const label = `${entry.name}${entry.set ? ` (${entry.set.toUpperCase()})` : ''}${entry.number ? ` ${entry.number}` : ''}`;
        const card = cards[index];
        if (!card) {
            notes.push(`Scryfall does not know ${label}.`);
            return;
        }
        const { printing } = card;
        if (entry.set && (printing.set !== entry.set || (entry.number && printing.collector_number !== entry.number))) {
            notes.push(`Scryfall does not have ${label}, so it takes the printing ${printing.set.toUpperCase()} ${printing.collector_number} of ${printing.name}.`);
        }
        found.push({ board: entry.board, quantity: entry.quantity, ...card });
    });
    return { entries: found, notes };
}

// The id of the entry in the list stands in for the Moxfield id, so updating the list keeps the edits made here.
function listCard(deck: DeckConfig, board: string, name: string, quantity: number, entry: string, tcgCard: TcgCard): OrderCard {
    return {
        id: randomUUID(), deck: deck.url, board, name, quantity, isToken: false, excluded: false, tcgCard,
        imported: { moxfieldId: entry, quantity, printingId: tcgCardKey(tcgCard) }
    };
}

// The cards of a pasted deck list, and notes on the lines that were not found or print from another image.
export async function importDeckList(deck: DeckConfig, tcg: ListTcg, language: string, onProgress?: OnProgress, signal?: AbortSignal): Promise<{ cards: OrderCard[], notes: string[] }> {
    switch (tcg) {
        case 'yugioh': return await importYgoList(deck, onProgress, signal);
        case 'pokemon': return await importPokemonList(deck, language, onProgress, signal);
        case 'lorcana': return await importLorcanaList(deck, onProgress, signal);
        case 'onepiece': return await importOnePieceList(deck, onProgress, signal);
    }
}

// The first printing Lorcast has of each card, the one of its first set.
async function importLorcanaList(deck: DeckConfig, onProgress?: OnProgress, signal?: AbortSignal) {
    const { entries, unknown } = parseLorcanaList(deck.list ?? '');
    const notes = unknown.map(line => `The line "${line}" is no card.`);
    const cards: OrderCard[] = [];
    for (const [done, entry] of entries.entries()) {
        signal?.throwIfAborted();
        onProgress?.({ type: 'progress', done, total: entries.length, message: `Looking up ${entry.name} on Lorcast` });
        const printing = (await searchLorcanaPrintings(entry.name))[0];
        if (!printing) {
            notes.push(`Lorcast does not know ${entry.name}.`);
            continue;
        }
        cards.push(listCard(deck, DeckData.MainBoard, lorcanaName(printing), entry.quantity, entry.name.toLowerCase(),
            { tcg: 'lorcana', id: printing.id, image: printing.image_uris!.digital!.large! }));
    }
    return { cards, notes };
}

// The regular artwork of each card; the parallel arts are on the card editor's Artworks tab.
async function importOnePieceList(deck: DeckConfig, onProgress?: OnProgress, signal?: AbortSignal) {
    const { entries, unknown } = parseOnePieceList(deck.list ?? '');
    const notes = unknown.map(line => `The line "${line}" is no card.`);
    const cards: OrderCard[] = [];
    for (const [done, entry] of entries.entries()) {
        signal?.throwIfAborted();
        onProgress?.({ type: 'progress', done, total: entries.length, message: `Looking up ${entry.name} on optcgapi.com` });
        const card = (await findOnePieceCards(entry.name))[0];
        if (!card) {
            notes.push(`optcgapi.com does not know ${entry.name}.`);
            continue;
        }
        cards.push(listCard(deck, DeckData.MainBoard, onePieceName(card), entry.quantity, entry.name, { tcg: 'onepiece', id: card.card_image_id, image: card.card_image }));
    }
    return { cards, notes };
}

async function importYgoList(deck: DeckConfig, onProgress?: OnProgress, signal?: AbortSignal) {
    const { entries, unknown } = parseYgoList(deck.list ?? '');
    const wanted = entries.filter(entry => deck.data.includes(entry.board));
    onProgress?.({ type: 'progress', done: 0, total: 0, message: 'Looking up the cards on YGOPRODeck' });
    const found = wanted.length > 0 ? await findYgoCards([...new Set(wanted.map(entry => entry.passcode))]) : [];
    signal?.throwIfAborted();

    const notes = unknown.map(line => `The line "${line}" is no passcode.`);
    const cards: OrderCard[] = [];
    for (const entry of wanted) {
        const card = found.find(candidate => candidate.id === entry.passcode || candidate.card_images.some(image => image.id === entry.passcode));
        if (!card) {
            notes.push(`YGOPRODeck does not know the passcode ${entry.passcode}.`);
            continue;
        }
        const image = card.card_images.find(candidate => candidate.id === entry.passcode) ?? card.card_images[0]!;
        cards.push(listCard(deck, entry.board, card.name, entry.quantity, String(entry.passcode), { tcg: 'yugioh', id: image.id, image: image.image_url }));
    }
    return { cards, notes };
}

async function importPokemonList(deck: DeckConfig, language: string, onProgress?: OnProgress, signal?: AbortSignal) {
    const { entries, unknown } = parsePtcgl(deck.list ?? '');
    // A list names many cards of the same sets, which are each asked for once.
    const requests = new Map<string, Promise<unknown>>();
    const once = <T>(key: string, load: () => Promise<T>) => {
        if (!requests.has(key)) requests.set(key, load());
        return requests.get(key) as Promise<T>;
    };
    const sameNumber = (a: string, b: string) => a.replace(/^0+(?=.)/, '').toLowerCase() === b.replace(/^0+(?=.)/, '').toLowerCase();

    const find = async (entry: PtcglEntry, lang: string): Promise<{ card: TcgdexCard, standIn: boolean } | undefined> => {
        const setId = await once(`set ${entry.set}`, () => findTcgdexSet(entry.set));
        const inSet = setId ? (await once(`${lang} ${setId}`, () => tcgdexSetCards(lang, setId))).find(card => sameNumber(card.localId, entry.number)) : undefined;
        if (inSet?.image) return { card: inSet, standIn: false };
        // Cards without an image of their own, like the basic energies, print as another card of the same name.
        const name = inSet?.name ?? (lang === 'en' ? entry.name : undefined);
        const standIn = name && (await once(`${lang} ${name}`, () => searchTcgdexCards(lang, name))).find(card => card.image);
        return standIn ? { card: standIn, standIn: true } : undefined;
    };

    let done = 0;
    const found = await Promise.all(entries.map(async entry => {
        const own = await find(entry, language);
        const result = own ? { ...own, lang: language } : language === 'en' ? undefined : await find(entry, 'en').then(english => english && { ...english, lang: 'en' });
        if (!signal?.aborted) onProgress?.({ type: 'progress', done: ++done, total: entries.length, message: `Looking up ${entry.name} on TCGdex` });
        return result;
    }));
    signal?.throwIfAborted();

    const notes = unknown.map(line => `The line "${line}" is no card.`);
    const languageName = POKEMON_LANGUAGES.find(([code]) => code === language)?.[1] ?? language;
    const cards: OrderCard[] = [];
    entries.forEach((entry, index) => {
        const label = `${entry.name} ${entry.set} ${entry.number}`;
        const result = found[index];
        if (!result) {
            notes.push(`TCGdex does not know ${label}.`);
            return;
        }
        if (result.standIn) notes.push(`${label} has no image and prints as ${result.card.id}.`);
        else if (result.lang !== language) notes.push(`${label} has no ${languageName} image and prints in English.`);
        const tcgCard: TcgCard = { tcg: 'pokemon', id: result.card.id, lang: result.lang, image: `${result.card.image}/high.png` };
        cards.push(listCard(deck, DeckData.MainBoard, result.card.name, entry.quantity, `${entry.set} ${entry.number}`, tcgCard));
    });
    return { cards, notes };
}

// The board of a Sorcery deck, the boards to tick that take it in and its name here; the avatar always comes along.
const SORCERY_BOARDS: [SorceryDeckEntry['board'], DeckData | undefined, string][] = [
    ['Avatar', undefined, 'avatar'], ['Main', DeckData.MainBoard, DeckData.MainBoard], ['Collection', DeckData.SideBoard, 'collection'], ['Maybeboard', DeckData.Considering, DeckData.Considering]
];

// The cards of a Sorcery deck in the printings it names; a printing without an image is replaced by another of the card.
export async function importSorceryDeck(deck: DeckConfig, onProgress?: OnProgress, signal?: AbortSignal): Promise<{ name: string, cards: OrderCard[], notes: string[] }> {
    onProgress?.({ type: 'progress', done: 0, total: 0, message: 'Loading the deck from sorcerytcg.com' });
    const sorcery = await getSorceryDeck(deck.url, signal);
    onProgress?.({ type: 'progress', done: 0, total: 0, message: 'Looking up the card images' });

    const cards: OrderCard[] = [];
    const notes: string[] = [];
    for (const [board, data, boardName] of SORCERY_BOARDS) {
        if (data && !deck.data.includes(data)) continue;
        for (const entry of sorcery.decklist.filter(entry => entry.board === board)) {
            const image = await findSorceryImage(entry.printing.slug);
            const printing = image ? { slug: entry.printing.slug, image } : (await searchSorceryPrintings(entry.card.name))[0];
            signal?.throwIfAborted();
            if (!printing) {
                notes.push(`sorcerytcg.com has no image of ${entry.card.name}.`);
                continue;
            }
            if (!image) notes.push(`${entry.card.name} ${entry.printing.slug} has no image and prints as ${printing.slug}.`);
            cards.push(listCard(deck, boardName, entry.card.name, entry.quantity, entry.id, { tcg: 'sorcery', id: printing.slug, image: printing.image }));
        }
    }
    return { name: sorcery.name, cards, notes };
}

// The other artworks of a Yu-Gi-Oh card, the printings of a Pokémon card in a language or of a Lorcana or Sorcery card, by the card's name,
// or the artworks of a One Piece card, by its id.
export async function searchTcgCards(tcg: TcgCard['tcg'], name: string, language: string): Promise<TcgCard[]> {
    if (tcg === 'yugioh') return await searchYgoArtworks(name);
    if (tcg === 'sorcery') return (await searchSorceryPrintings(name)).map(printing => ({ tcg: 'sorcery' as const, id: printing.slug, image: printing.image }));
    if (tcg === 'lorcana') return (await searchLorcanaPrintings(name)).map(card => ({ tcg: 'lorcana' as const, id: card.id, image: card.image_uris!.digital!.large! }));
    if (tcg === 'onepiece') return (await findOnePieceCards(name)).map(card => ({ tcg: 'onepiece' as const, id: card.card_image_id, image: card.card_image }));
    return (await searchTcgdexCards(language, name))
        .filter(card => card.image)
        .map(card => ({ tcg: 'pokemon' as const, id: card.id, lang: language, image: `${card.image}/high.png` }));
}
