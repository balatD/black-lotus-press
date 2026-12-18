import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { ScryfallCard } from "../model.js";
import type { MoxfieldCardDetails } from "./moxfield.js";
import { findCardsById, findListCards, findPrintingInLanguage, findScryfallCards, searchCards, searchDeckCards, searchPrintings, searchTokens, toCardFacts } from "./scryfall.js";

afterEach(() => mock.restoreAll());

function printing(id: string, extra: Partial<ScryfallCard> = {}) {
    return {
        id, oracle_id: 'oracle-1', name: 'Sol Ring', set: 'tst', collector_number: '1', lang: 'en', full_art: false, frame: '2015', type_line: 'Artifact', layout: 'normal',
        prices: { eur: '1.20', usd: '1.50' }, released_at: '2024-11-15', oracle_text: 'dropped', ...extra
    };
}

function mockPages(pages: Record<string, unknown>) {
    const urls: string[] = [];
    mock.method(globalThis, 'fetch', async (url: string) => {
        urls.push(url);
        const page = Object.entries(pages).find(([part]) => url.includes(part))?.[1];
        return page ? Response.json(page) : new Response('{"object":"error"}', { status: 404 });
    });
    return urls;
}

test('searchPrintings waits out the 30 seconds Scryfall blocks it for after a 429, then asks again', async () => {
    const statuses = [429, 200];
    const asked: number[] = [];
    // From the real time on, which the limiter took when it was made.
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    const start = Date.now();
    mock.method(globalThis, 'fetch', async () => {
        asked.push(Date.now() - start);
        return statuses.shift() === 429
            ? new Response('{"object":"error","code":"rate_limited"}', { status: 429 })
            : Response.json({ data: [printing('a')], has_more: false });
    });

    try {
        let done = false;
        const search = searchPrintings({ name: 'Sol Ring', printing: printing('a') }).finally(() => done = true);
        for (let second = 0; !done && second < 60; second++) {
            await new Promise(resolve => setImmediate(resolve));
            mock.timers.tick(1000);
        }

        assert.deepEqual((await search).map(p => p.id), ['a']);
        assert.equal(asked.length, 2);
        assert.ok(asked[1]! - asked[0]! >= 30_000, `asked again after ${asked[1]! - asked[0]!} ms`);
    } finally {
        mock.timers.reset();
    }
});

test('searchPrintings finds all printings by oracle id, including extras, across pages', async () => {
    const urls = mockPages({
        'page=2': { data: [printing('b')], has_more: false },
        'search': { data: [printing('a')], has_more: true, next_page: 'https://api.scryfall.com/cards/search?page=2' }
    });

    const printings = await searchPrintings({ name: 'Sol Ring', printing: printing('a') });

    assert.deepEqual(printings.map(p => p.id), ['a', 'b']);
    assert.match(decodeURIComponent(urls[0]!), /q=oracleid:oracle-1&unique=prints/);
    assert.match(urls[0]!, /include_extras=true/);
    assert.ok(!('oracle_text' in printings[0]!), 'printings are trimmed');
    assert.deepEqual(printings[0]!.prices, { eur: '1.20', usd: '1.50' });
    assert.equal(printings[0]!.released_at, '2024-11-15');
});

test('searchPrintings uses the face oracle id of reversible cards', async () => {
    const urls = mockPages({ 'search': { data: [], has_more: false } });
    const { oracle_id: _, ...reversible } = printing('a');

    await searchPrintings({ name: 'Sol Ring', printing: { ...reversible, card_faces: [{ name: 'Sol Ring', oracle_id: 'face-oracle', type_line: 'Artifact' }] } });

    assert.match(decodeURIComponent(urls[0]!), /oracleid:face-oracle/);
});

test('searchPrintings falls back to the exact name and returns nothing when Scryfall finds nothing', async () => {
    const urls = mockPages({});

    assert.deepEqual(await searchPrintings({ name: 'A-The One Ring' }), []);
    assert.match(decodeURIComponent(urls[0]!), /q=!"A-The One Ring"/);
});

test('searchTokens finds paper tokens by name, one per artwork, and nothing when no token has the name', async () => {
    const urls = mockPages({ 'clue': { data: [printing('t1', { name: 'Clue', type_line: 'Token Artifact — Clue', layout: 'token' })], has_more: false } });

    const tokens = await searchTokens('clue');
    assert.deepEqual(tokens.map(token => [token.id, token.name]), [['t1', 'Clue']]);
    const url = new URL(urls[0]!);
    assert.equal(url.searchParams.get('q'), 't:token -is:digital clue');
    assert.equal(url.searchParams.get('unique'), 'art');

    assert.deepEqual(await searchTokens('zzqx'), []);
});

test('searchCards finds paper cards by name, one per card, and nothing when no card has the name', async () => {
    const urls = mockPages({ 'sol': { data: [printing('c1')], has_more: false } });

    const cards = await searchCards('sol');
    assert.deepEqual(cards.map(card => [card.id, card.name]), [['c1', 'Sol Ring']]);
    assert.ok(!('oracle_text' in cards[0]!), 'cards are trimmed');
    const url = new URL(urls[0]!);
    assert.equal(url.searchParams.get('q'), '-t:token game:paper sol');
    assert.equal(url.searchParams.get('unique'), 'cards');

    assert.deepEqual(await searchCards('zzqx'), []);
});

test('findScryfallCards looks up 75 cards a request, and a card Scryfall does not know by its id by its name and set', async () => {
    const calls: { url: string, ids?: string[] }[] = [];
    mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        const ids = init?.body ? (JSON.parse(String(init.body)) as { identifiers: { id: string }[] }).identifiers.map(identifier => identifier.id) : undefined;
        calls.push({ url, ...(ids ? { ids } : {}) });
        if (ids) return Response.json({ data: ids.filter(id => id !== UNKNOWN).map(id => printing(id)), not_found: ids.filter(id => id === UNKNOWN).map(id => ({ id })) });
        return Response.json(printing(`named-${new URL(url).searchParams.get('exact')}`));
    });
    const UNKNOWN = '00000000-0000-4000-8000-000000000079';
    // A malformed id would make Scryfall refuse the whole request, so that card is looked up by name right away.
    const ids = [...Array.from({ length: 80 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`), ''];
    const cards: MoxfieldCardDetails[] = ids.map((scryfall_id, i) => ({ id: `m${i}`, name: `Card ${i}`, set: 'tst', cn: '1', scryfall_id, isToken: false, type_line: 'Artifact', card_faces: [] }));
    const lookedUp: string[] = [];

    const { printings: found } = await findScryfallCards(cards, card => lookedUp.push(card.id));

    assert.deepEqual(calls.filter(call => call.ids).map(call => [call.url, call.ids!.length]), [
        ['https://api.scryfall.com/cards/collection', 75], ['https://api.scryfall.com/cards/collection', 5]
    ]);
    assert.deepEqual(calls.filter(call => !call.ids).map(call => decodeURIComponent(call.url)).sort(), [
        'https://api.scryfall.com/cards/named?exact=Card 79&set=tst', 'https://api.scryfall.com/cards/named?exact=Card 80&set=tst'
    ]);
    assert.equal(found.size, 81);
    assert.equal(found.get('m0')?.id, ids[0]);
    assert.equal(found.get('m79')?.id, 'named-Card 79');
    assert.equal(found.get('m80')?.id, 'named-Card 80');
    assert.equal(lookedUp.length, 81);
});

test('findScryfallCards collects the tokens Scryfall relates to the cards once each, also for cards looked up by name', async () => {
    const KNOWN = '00000000-0000-4000-8000-000000000001';
    const part = (id: string, component: string) => ({ object: 'related_card', id, component, name: `Part ${id}`, type_line: 'Token Creature — Soldier' });
    mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => Response.json(init?.body
        ? { data: [{ ...printing(KNOWN), all_parts: [part('t1', 'token'), part('emblem', 'combo_piece')] }] }
        : { ...printing('named'), all_parts: [part('t1', 'token'), part('t2', 'token')] }));
    const card = (id: string, scryfall_id: string): MoxfieldCardDetails => ({ id, name: `Card ${id}`, set: 'tst', cn: '1', scryfall_id, isToken: false, type_line: 'Artifact', card_faces: [] });

    const { tokens } = await findScryfallCards([card('a', KNOWN), card('b', '')]);

    assert.deepEqual(tokens.map(token => token.id), ['t1', 't2']);
});

test('searchPrintings asks for the printings in a language other than English', async () => {
    const urls = mockPages({ 'cards/search': { data: [printing('de', { lang: 'de' })], has_more: false } });

    await searchPrintings({ name: 'Sol Ring', printing: printing('a') }, 'de');
    await searchPrintings({ name: 'Sol Ring', printing: printing('a') }, 'en');

    assert.equal(new URL(urls[0]!).searchParams.get('q'), 'oracleid:oracle-1 lang:de');
    assert.equal(new URL(urls[1]!).searchParams.get('q'), 'oracleid:oracle-1');
});

test('findPrintingInLanguage looks up the same set and number in the language, and finds nothing without a scan', async () => {
    const urls = mockPages({
        'cards/tst/1%E2%98%85/ja': printing('ja', { lang: 'ja', image_status: 'lowres' }),
        'cards/tst/2/ja': printing('blank', { lang: 'ja', image_status: 'placeholder' })
    });

    assert.equal((await findPrintingInLanguage({ set: 'tst', collector_number: '1★' }, 'ja'))?.id, 'ja');
    assert.equal(await findPrintingInLanguage({ set: 'tst', collector_number: '2' }, 'ja'), undefined);
    assert.equal(await findPrintingInLanguage({ set: 'tst', collector_number: '3' }, 'ja'), undefined);
    assert.equal(urls[0], 'https://api.scryfall.com/cards/tst/1%E2%98%85/ja');
});

test('toCardFacts keeps what the deck builder needs, from the front face of a double-faced card, and how many copies a deck can have', () => {
    const delver = {
        ...printing('delver'), cmc: 1, color_identity: ['U'], legalities: { modern: 'legal', standard: 'not_legal' },
        card_faces: [{ name: 'Delver of Secrets', mana_cost: '{U}', colors: ['U'], oracle_text: 'Look at the top card.' }, { name: 'Insectile Aberration', mana_cost: '', colors: ['U'], oracle_text: 'Flying' }]
    };
    assert.deepEqual(toCardFacts(delver), { cmc: 1, manaCost: '{U}', colors: ['U'], colorIdentity: ['U'], legalities: { modern: 'legal', standard: 'not_legal' }, tokens: [] });

    const rats = { ...printing('rats'), oracle_text: 'A deck can have any number of cards named Relentless Rats.', all_parts: [{ id: 'rats', component: 'token', name: 'Rat' }, { id: 't1', component: 'token', name: 'Rat' }, { id: 'e1', component: 'combo_piece', name: 'Emblem' }] };
    assert.deepEqual([toCardFacts(rats).copyLimit, toCardFacts(rats).tokens], ['any', [{ id: 't1', name: 'Rat' }]]);
    assert.equal(toCardFacts({ ...printing('dwarves'), oracle_text: 'A deck can have up to seven cards named Seven Dwarves.' }).copyLimit, 7);
    assert.equal(toCardFacts(printing('ring')).copyLimit, undefined);
});

test('searchDeckCards searches paper cards in Scryfall\'s syntax a page at a time, and reports a query Scryfall cannot read', async () => {
    const urls: string[] = [];
    mock.method(globalThis, 'fetch', async (url: string) => {
        urls.push(url);
        if (url.includes('page=2')) return Response.json({ data: [{ ...printing('b'), cmc: 2 }], total_cards: 176, has_more: false });
        if (url.includes('bad')) return Response.json({ object: 'error', details: 'All of your terms were ignored.' }, { status: 400 });
        if (url.includes('zzqx')) return new Response('{"object":"error"}', { status: 404 });
        return Response.json({ data: [printing('a')], total_cards: 176, has_more: true });
    });

    const first = await searchDeckCards('t:goblin cmc<=2');
    assert.deepEqual([first.cards.map(card => card.printing.id), first.total, first.more], [['a'], 176, true]);
    assert.equal((await searchDeckCards('t:goblin cmc<=2', 2)).cards[0]!.facts.cmc, 2);
    const url = new URL(urls[0]!);
    assert.deepEqual([url.searchParams.get('q'), url.searchParams.get('unique'), url.searchParams.get('page')], ['game:paper t:goblin cmc<=2', 'cards', '1']);

    assert.deepEqual(await searchDeckCards('zzqx'), { cards: [], total: 0, more: false });
    await assert.rejects(searchDeckCards('bad'), /All of your terms were ignored/);
});

test('findListCards looks up 75 cards a request by set and number, name and set or name, and a card Scryfall does not have like that by its name alone', async () => {
    const bodies: unknown[][] = [];
    const named: string[] = [];
    mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        if (init?.body) {
            const identifiers = (JSON.parse(String(init.body)) as { identifiers: Record<string, string>[] }).identifiers;
            bodies.push(identifiers);
            return Response.json({
                data: identifiers.filter(identifier => identifier.name !== 'Nonsense' && identifier.collector_number !== '999')
                    .map(identifier => printing(`${identifier.set ?? 'any'}-${identifier.collector_number ?? identifier.name}`, {
                        name: identifier.name === 'delver of secrets' ? 'Delver of Secrets // Insectile Aberration' : identifier.name ?? 'Card',
                        set: identifier.set ?? 'tst', collector_number: identifier.collector_number ?? '1',
                        ...(identifier.name === 'delver of secrets' ? { card_faces: [{ name: 'Delver of Secrets', type_line: 'Creature' }, { name: 'Insectile Aberration', type_line: 'Creature' }] } : {})
                    }))
            });
        }
        const name = new URL(url).searchParams.get('fuzzy')!;
        named.push(name);
        return name === 'Nonsense' ? new Response('{"object":"error"}', { status: 404 }) : Response.json(printing(`fuzzy-${name}`, { name }));
    });
    const cards = [
        { name: 'Sol Ring', set: 'C21', number: '263' }, { name: 'Bolt', set: 'm10' }, { name: 'delver of secrets' }, { name: 'Nonsense' }, { name: 'Lost', set: 'tst', number: '999' },
        ...Array.from({ length: 75 }, (_, i) => ({ name: `Card ${i}` }))
    ];

    const found = await findListCards(cards);

    assert.deepEqual(bodies.map(body => body.length), [75, 5]);
    assert.deepEqual(bodies[0]!.slice(0, 3), [{ set: 'c21', collector_number: '263' }, { name: 'Bolt', set: 'm10' }, { name: 'delver of secrets' }]);
    assert.deepEqual(named, ['Nonsense', 'Lost']);
    assert.deepEqual(found.slice(0, 5).map(card => card?.printing.id), ['c21-263', 'm10-Bolt', 'any-delver of secrets', undefined, 'fuzzy-Lost']);
    assert.equal(found.length, 80);
    assert.equal(found[79]?.printing.name, 'Card 74');
});

test('findCardsById looks up 75 cards a request by their id, once each, and leaves out ids that are no UUID', async () => {
    const bodies: string[][] = [];
    mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
        const ids = (JSON.parse(String(init!.body)) as { identifiers: { id: string }[] }).identifiers.map(identifier => identifier.id);
        bodies.push(ids);
        return Response.json({ data: ids.slice(1).map(id => ({ ...printing(id), all_parts: [{ id: 'goblin', component: 'token', name: 'Goblin' }] })) });
    });
    const ids = Array.from({ length: 76 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);

    const found = await findCardsById([...ids, ids[0]!, 'not-a-uuid']);

    assert.deepEqual(bodies.map(body => body.length), [75, 1]);
    assert.equal(found.length, 74);
    assert.deepEqual(found[0]!.facts.tokens, [{ id: 'goblin', name: 'Goblin' }]);
});
