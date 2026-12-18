import type { MoxfieldCardDetails } from "./moxfield.js";
import type { OrderCard, ScryfallCard } from "../model.js";
import type { CardFacts, FoundCard } from "../decks.js";
import Bottleneck from "bottleneck";

// Scryfall allows two searches, two lookups by name and two collections a second. Requests sent 500 ms apart can arrive closer together.
const scryfallSearchBottleneck = new Bottleneck({
    maxConcurrent: 1,
    minTime: 600
});

// After a 429 Scryfall turns the application away for 30 seconds, and asking on regardless may get it banned.
const RATE_LIMIT_PAUSE_MS = 31_000;
let blockedUntil = 0;

async function waitOutBlock() {
    const wait = blockedUntil - Date.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
}

// Waits inside the limiter, so its other requests wait as well. A second 429 is left to the caller.
function scryfallFetch(limiter: Bottleneck, url: string, init: RequestInit): Promise<Response> {
    return limiter.schedule(async () => {
        await waitOutBlock();
        const response = await fetch(url, init);
        if (response.status !== 429) return response;

        blockedUntil = Date.now() + RATE_LIMIT_PAUSE_MS;
        await waitOutBlock();
        return await fetch(url, init);
    });
}

// Lookups of a printing by its set and number; Scryfall asks for no more than ten requests a second.
const scryfallCardBottleneck = new Bottleneck({
    maxConcurrent: 1,
    minTime: 120
});

// The image files on *.scryfall.io have no rate limit.
const scryfallImageBottleneck = new Bottleneck({
    maxConcurrent: 10
})

const scryfallUserAgent = "BlackLotusPress/1.0";
const jsonHeaders = { "Accept": "application/json", "User-Agent": scryfallUserAgent };

const PRINTING_FIELDS = ['id', 'oracle_id', 'name', 'set', 'set_name', 'collector_number', 'lang', 'image_status', 'image_uris', 'illustration_id',
    'full_art', 'frame', 'security_stamp', 'promo_types', 'type_line', 'layout',
    'prices', 'released_at', 'border_color', 'frame_effects', 'digital', 'finishes'];
const FACE_FIELDS = ['name', 'oracle_id', 'type_line', 'image_uris', 'illustration_id'];

function pick(source: Record<string, unknown>, fields: string[]) {
    return Object.fromEntries(fields.filter(field => source[field] !== undefined).map(field => [field, source[field]]));
}

// Orders store the printing, so only the fields the tool uses are kept.
export function toPrinting(json: Record<string, unknown>): ScryfallCard {
    const printing = pick(json, PRINTING_FIELDS);
    if (Array.isArray(json.card_faces)) {
        printing.card_faces = json.card_faces.map(face => pick(face, FACE_FIELDS));
    }
    return printing as ScryfallCard;
}

const COPY_COUNTS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

// Double-faced cards have their mana cost and colours on their faces; the front face counts.
export function toCardFacts(json: Record<string, unknown>): CardFacts {
    const faces = (json.card_faces ?? []) as Record<string, unknown>[];
    const text = [json.oracle_text, ...faces.map(face => face.oracle_text)].filter(Boolean).join('\n');
    const upTo = text.match(/A deck can have up to (\w+) cards named/i)?.[1]?.toLowerCase();
    const copyLimit = /A deck can have any number of cards named/i.test(text) ? 'any' as const : upTo ? COPY_COUNTS[upTo] ?? Number(upTo) : undefined;
    const tokens = ((json.all_parts ?? []) as ScryfallRelatedCard[])
        .filter(part => part.component === 'token' && part.id !== json.id)
        .map(({ id, name }) => ({ id, name }));
    return {
        cmc: (json.cmc ?? faces[0]?.cmc ?? 0) as number,
        manaCost: (json.mana_cost ?? faces[0]?.mana_cost ?? '') as string,
        colors: (json.colors ?? faces[0]?.colors ?? []) as string[],
        colorIdentity: (json.color_identity ?? []) as string[],
        legalities: (json.legalities ?? {}) as Record<string, string>,
        ...(copyLimit !== undefined && !Number.isNaN(copyLimit) ? { copyLimit } : {}),
        tokens
    };
}

function toFoundCard(json: Record<string, unknown>): FoundCard {
    return { printing: toPrinting(json), facts: toCardFacts(json) };
}

// As many cards as Scryfall takes in one request for a collection.
const COLLECTION_SIZE = 75;
// Scryfall refuses the whole collection when one id is no valid UUID.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// One of Scryfall's all_parts; tokens have the component 'token', emblems and dungeons are 'combo_piece'.
export type ScryfallRelatedCard = {
    id: string,
    component: string,
    name: string,
    type_line: string
};

type CardToLookUp = Pick<MoxfieldCardDetails, 'id' | 'name' | 'set' | 'scryfall_id'>;

// The printings of the cards by their id, and the tokens Scryfall relates to them. A card Scryfall no longer has under its id is looked up by its name and set.
export async function findScryfallCards(cards: CardToLookUp[], onLookedUp?: (card: CardToLookUp) => void): Promise<{ printings: Map<string, ScryfallCard>, tokens: ScryfallRelatedCard[] }> {
    const found = new Map<string, ScryfallCard>();
    const tokens = new Map<string, ScryfallRelatedCard>();
    const collectTokens = (json: Record<string, unknown>) => {
        for (const part of (json.all_parts ?? []) as ScryfallRelatedCard[]) {
            if (part.component === 'token') tokens.set(part.id, part);
        }
    };
    const lookUpByName = async (card: CardToLookUp) => {
        const json = await findByName(card);
        if (json) {
            collectTokens(json);
            found.set(card.id, toPrinting(json));
        }
        onLookedUp?.(card);
    };

    for (const card of cards.filter(card => !UUID.test(card.scryfall_id))) await lookUpByName(card);
    const known = cards.filter(card => UUID.test(card.scryfall_id));
    for (let start = 0; start < known.length; start += COLLECTION_SIZE) {
        const batch = known.slice(start, start + COLLECTION_SIZE);
        const response = await scryfallFetch(scryfallSearchBottleneck, 'https://api.scryfall.com/cards/collection', {
            method: 'POST',
            headers: { ...jsonHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifiers: batch.map(card => ({ id: card.scryfall_id })) })
        });
        if (!response.ok) {
            throw new Error(`Scryfall lookup of ${batch.length} cards failed (${response.status}): ${await response.text()}`);
        }

        const data = (await response.json() as { data: Record<string, unknown>[] }).data;
        data.forEach(collectTokens);
        const printings = new Map(data.map(json => [json.id as string, toPrinting(json)]));
        for (const card of batch) {
            const printing = printings.get(card.scryfall_id);
            if (printing) {
                found.set(card.id, printing);
                onLookedUp?.(card);
            } else {
                await lookUpByName(card);
            }
        }
    }
    return { printings: found, tokens: [...tokens.values()] };
}

async function findByName(card: CardToLookUp): Promise<Record<string, unknown> | undefined> {
    const response = await scryfallFetch(scryfallSearchBottleneck, `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(card.name)}&set=${card.set}`, { headers: jsonHeaders });
    if (response.status === 404) return undefined;
    if (response.status !== 200) {
        throw new Error(`Scryfall lookup of ${card.name} failed (${response.status}): ${await response.text()}`);
    }
    return await response.json() as Record<string, unknown>;
}

// All printings of the card, newest first. Tokens and other extras are included.
// Without a language, or in English, they are the English printings and those only printed in another language.
export async function searchPrintings(card: Pick<OrderCard, 'name' | 'printing'>, language?: string): Promise<ScryfallCard[]> {
    // Reversible cards only carry the oracle id on their faces.
    const oracleId = card.printing?.oracle_id ?? card.printing?.card_faces?.[0]?.oracle_id;
    const query = (oracleId ? `oracleid:${oracleId}` : `!"${card.name}"`) + (language && language !== 'en' ? ` lang:${language}` : '');

    const printings: ScryfallCard[] = [];
    let url: string | undefined = `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&unique=prints&order=released&dir=desc&include_extras=true`;
    while (url) {
        const pageUrl: string = url;
        const response = await scryfallFetch(scryfallSearchBottleneck, pageUrl, { headers: jsonHeaders });
        if (response.status === 404) break;
        if (!response.ok) {
            throw new Error(`Scryfall search for ${card.name} failed (${response.status}): ${await response.text()}`);
        }

        const page = await response.json() as { data: Record<string, unknown>[], has_more: boolean, next_page?: string };
        printings.push(...page.data.map(toPrinting));
        url = page.has_more ? page.next_page : undefined;
    }

    return printings;
}

// The same printing in another language, if Scryfall has it with a scan; low-resolution scans count.
export async function findPrintingInLanguage(printing: Pick<ScryfallCard, 'set' | 'collector_number'>, language: string): Promise<ScryfallCard | undefined> {
    const response = await scryfallFetch(scryfallCardBottleneck,
        `https://api.scryfall.com/cards/${printing.set}/${encodeURIComponent(printing.collector_number)}/${language}`, { headers: jsonHeaders });
    if (response.status === 404) return undefined;
    if (!response.ok) {
        throw new Error(`Scryfall lookup of ${printing.set.toUpperCase()} #${printing.collector_number} in ${language} failed (${response.status}): ${await response.text()}`);
    }
    const found = toPrinting(await response.json() as Record<string, unknown>);
    return found.image_status === 'missing' || found.image_status === 'placeholder' ? undefined : found;
}

// Paper tokens whose name has the words, one per artwork, newest first; the first page of results is plenty to choose from.
export async function searchTokens(name: string): Promise<ScryfallCard[]> {
    const query = `t:token -is:digital ${name}`;
    const response = await scryfallFetch(scryfallSearchBottleneck,
        `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&unique=art&order=released&dir=desc`, { headers: jsonHeaders });
    if (response.status === 404) return [];
    if (!response.ok) {
        throw new Error(`Scryfall search for tokens named ${name} failed (${response.status}): ${await response.text()}`);
    }
    return (await response.json() as { data: Record<string, unknown>[] }).data.map(toPrinting);
}

// Paper cards whose name has the words, one per card, by name; tokens have their own search.
export async function searchCards(name: string): Promise<ScryfallCard[]> {
    const query = `-t:token game:paper ${name}`;
    const response = await scryfallFetch(scryfallSearchBottleneck,
        `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&unique=cards&order=name`, { headers: jsonHeaders });
    if (response.status === 404) return [];
    if (!response.ok) {
        throw new Error(`Scryfall search for cards named ${name} failed (${response.status}): ${await response.text()}`);
    }
    return (await response.json() as { data: Record<string, unknown>[] }).data.map(toPrinting);
}

// Paper cards that match a query in Scryfall's syntax, one per card, by name, a page of 175 at a time.
export async function searchDeckCards(query: string, page = 1): Promise<{ cards: FoundCard[], total: number, more: boolean }> {
    const response = await scryfallFetch(scryfallSearchBottleneck,
        `https://api.scryfall.com/cards/search?q=${encodeURIComponent(`game:paper ${query}`)}&unique=cards&order=name&page=${page}`, { headers: jsonHeaders });
    if (response.status === 404) return { cards: [], total: 0, more: false };
    if (!response.ok) {
        // A query Scryfall cannot read comes back with its explanation.
        const details = await response.json().then(json => (json as { details?: string }).details).catch(() => undefined);
        throw new Error(details ?? `Scryfall search for ${query} failed (${response.status})`);
    }
    const result = await response.json() as { data: Record<string, unknown>[], total_cards: number, has_more: boolean };
    return { cards: result.data.map(toFoundCard), total: result.total_cards, more: result.has_more };
}

export interface ListLookup {
    name: string;
    set?: string;
    number?: string;
}

function listIdentifier({ name, set, number }: ListLookup) {
    if (set && number) return { set: set.toLowerCase(), collector_number: number };
    return set ? { name, set: set.toLowerCase() } : { name };
}

function isListedCard(json: Record<string, unknown>, { name, set, number }: ListLookup) {
    if (set && number) return json.set === set.toLowerCase() && json.collector_number === number;
    const names = [json.name, ...((json.card_faces ?? []) as { name: string }[]).map(face => face.name)].map(found => String(found).toLowerCase());
    return names.includes(name.toLowerCase()) && (!set || json.set === set.toLowerCase());
}

// The cards of a deck list in the printings it names, in its order; a card Scryfall does not have like that is looked up by its name alone,
// which finds misspelt names and front faces too, and undefined when that finds nothing either.
export async function findListCards(cards: ListLookup[], onLookedUp?: (card: ListLookup) => void): Promise<(FoundCard | undefined)[]> {
    const found: (FoundCard | undefined)[] = [];
    const missing: number[] = [];
    for (let start = 0; start < cards.length; start += COLLECTION_SIZE) {
        const batch = cards.slice(start, start + COLLECTION_SIZE);
        const response = await scryfallFetch(scryfallSearchBottleneck, 'https://api.scryfall.com/cards/collection', {
            method: 'POST',
            headers: { ...jsonHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifiers: batch.map(listIdentifier) })
        });
        if (!response.ok) {
            throw new Error(`Scryfall lookup of ${batch.length} cards failed (${response.status}): ${await response.text()}`);
        }
        const data = (await response.json() as { data: Record<string, unknown>[] }).data;
        batch.forEach((card, offset) => {
            const json = data.find(candidate => isListedCard(candidate, card));
            if (json) {
                found[start + offset] = toFoundCard(json);
                onLookedUp?.(card);
            } else {
                missing.push(start + offset);
            }
        });
    }

    for (const index of missing) {
        const response = await scryfallFetch(scryfallSearchBottleneck, `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(cards[index]!.name)}`, { headers: jsonHeaders });
        if (response.ok) found[index] = toFoundCard(await response.json() as Record<string, unknown>);
        else if (response.status !== 404) throw new Error(`Scryfall lookup of ${cards[index]!.name} failed (${response.status}): ${await response.text()}`);
        onLookedUp?.(cards[index]!);
    }
    return Array.from({ length: cards.length }, (_, index) => found[index]);
}

// The cards with these Scryfall ids; ids Scryfall does not know are left out.
export async function findCardsById(ids: string[]): Promise<FoundCard[]> {
    const known = [...new Set(ids)].filter(id => UUID.test(id));
    const found: FoundCard[] = [];
    for (let start = 0; start < known.length; start += COLLECTION_SIZE) {
        const batch = known.slice(start, start + COLLECTION_SIZE);
        const response = await scryfallFetch(scryfallSearchBottleneck, 'https://api.scryfall.com/cards/collection', {
            method: 'POST',
            headers: { ...jsonHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifiers: batch.map(id => ({ id })) })
        });
        if (!response.ok) {
            throw new Error(`Scryfall lookup of ${batch.length} cards failed (${response.status}): ${await response.text()}`);
        }
        found.push(...(await response.json() as { data: Record<string, unknown>[] }).data.map(toFoundCard));
    }
    return found;
}

export async function fetchScryfallImage(url: string): Promise<Buffer> {
    const response = await scryfallImageBottleneck.schedule(() => fetch(url, {
        headers: {
            "Accept": "image/png,image/*;q=0.9,*/*;q=0.8",
            "User-Agent": scryfallUserAgent
        }
    }));

    if (!response.ok) {
        throw new Error(`Downloading ${url} failed (${response.status})`);
    }

    return Buffer.from(await response.arrayBuffer());
}
