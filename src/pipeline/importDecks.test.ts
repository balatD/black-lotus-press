import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import type { ArchidektDeck } from "../clients/archidekt.js";
import type { MoxfieldDeck } from "../clients/moxfield.js";
import { DeckData, PlaywrightChannel } from "../model.js";
import { archidektToOrderCards, importDeck, toOrderCards, translatePrintings } from "./importDecks.js";
import { searchTcgCards } from "./deckLists.js";

const moxfield = JSON.parse(await fs.readFile(new URL('./fixtures/moxfield-deck.json', import.meta.url), 'utf-8')) as MoxfieldDeck;

test('toOrderCards lists commanders first, then the selected boards and the tokens', () => {
    const entries = toOrderCards({ url: 'https://moxfield.com/decks/sauron', data: [DeckData.MainBoard, DeckData.Tokens] }, moxfield);

    assert.deepEqual(entries.map(({ card }) => [card.board, card.quantity, card.name, card.isToken]), [
        ['commanders', 1, 'Sauron, the Dark Lord', false],
        ['mainboard', 1, 'Living Death', false],
        ['mainboard', 1, 'Sol Ring', false],
        ['mainboard', 1, 'Mana Drain', false],
        ['mainboard', 3, 'Mountain', false],
        ['tokens', 1, 'Bird', true],
        ['tokens', 1, 'Bird', true]
    ]);
});

test('toOrderCards uses the exact printing chosen in Moxfield', () => {
    const entries = toOrderCards({ url: 'deck', data: [DeckData.MainBoard] }, moxfield);

    const manaDrain = entries.find(({ card }) => card.name === 'Mana Drain');
    assert.equal(manaDrain?.source.set, '2x2');
});

test('toOrderCards leaves out tokens unless they are selected', () => {
    const entries = toOrderCards({ url: 'deck', data: [DeckData.MainBoard] }, moxfield);

    assert.ok(entries.every(({ card }) => !card.isToken));
});

test('toOrderCards remembers what Moxfield had, for later updates', () => {
    const entries = toOrderCards({ url: 'deck', data: [DeckData.MainBoard] }, moxfield);

    const mountain = entries.find(({ card }) => card.name === 'Mountain')!;
    assert.deepEqual(mountain.card.imported, { moxfieldId: mountain.source.id, quantity: 3 });
});

test('toOrderCards gives every entry its own id and the deck url', () => {
    const entries = toOrderCards({ url: 'deck', data: [DeckData.MainBoard, DeckData.Tokens] }, moxfield);

    assert.equal(new Set(entries.map(({ card }) => card.id)).size, entries.length);
    assert.ok(entries.every(({ card }) => card.deck === 'deck' && !card.excluded));
});

test('toOrderCards marks the cards Moxfield has as foil or etched, also within split printings', () => {
    const deck = structuredClone(moxfield);
    const mainboard = Object.values(deck.boards.mainboard.cards);
    const finish = (name: string, value: string) => Object.assign(mainboard.find(card => card.card.name === name)!, { finish: value });
    finish('Sol Ring', 'foil');
    finish('Living Death', 'etched');
    const manaDrain = mainboard.find(card => card.card.name === 'Mana Drain')!;
    for (const printing of manaDrain.printingData ?? [manaDrain]) Object.assign(printing, { finish: 'foil' });

    const foils = toOrderCards({ url: 'deck', data: [DeckData.MainBoard] }, deck).filter(({ card }) => card.foil).map(({ card }) => card.name);

    assert.deepEqual(foils.sort(), ['Living Death', 'Mana Drain', 'Sol Ring']);
});

const archidekt = JSON.parse(await fs.readFile(new URL('./fixtures/archidekt-deck.json', import.meta.url), 'utf-8')) as ArchidektDeck;
const archidektCard = (deck: ArchidektDeck, name: string) => deck.cards.find(card => card.card.oracleCard.name === name)!;

test('archidektToOrderCards lists commanders first, then the selected boards, each card on the board of its first category', () => {
    const entries = archidektToOrderCards({ url: 'https://archidekt.com/decks/17558445', data: [DeckData.MainBoard, DeckData.Tokens, DeckData.Considering] }, archidekt);

    assert.deepEqual(entries.map(({ card }) => [card.board, card.quantity, card.name, card.isToken]), [
        ['commanders', 1, 'Sauron, the Dark Lord', false],
        ['commanders', 1, 'Baba Lysaga, Night Witch', false],
        ['mainboard', 1, 'Dimir Signet', false],
        ['mainboard', 5, 'Swamp', false],
        ['mainboard', 1, 'Barad-dûr', false],
        ['tokens', 1, 'Boo', true],
        ['maybeboard', 1, 'Fabled Passage', false],
        ['maybeboard', 1, 'Vorpal Sword', false]
    ]);
});

test('archidektToOrderCards takes the sideboard only when it is selected, and the companion always', () => {
    const deck = structuredClone(archidekt);
    archidektCard(deck, 'Dimir Signet').companion = true;
    archidektCard(deck, 'Swamp').categories = ['Sideboard'];
    const boards = (data: DeckData[]) => archidektToOrderCards({ url: 'deck', data }, deck).map(({ card }) => `${card.board} ${card.name}`);

    assert.ok(boards([DeckData.MainBoard]).includes('companions Dimir Signet'));
    assert.ok(!boards([DeckData.MainBoard]).some(entry => entry.endsWith('Swamp')));
    assert.ok(boards([DeckData.MainBoard, DeckData.SideBoard]).includes('sideboard Swamp'));
});

test('archidektToOrderCards marks the cards Archidekt has as foil or etched', () => {
    const foils = archidektToOrderCards({ url: 'deck', data: [DeckData.MainBoard] }, archidekt).filter(({ card }) => card.foil).map(({ card }) => card.name);

    assert.deepEqual(foils.sort(), ['Baba Lysaga, Night Witch', 'Barad-dûr', 'Sauron, the Dark Lord']);
});

test('archidektToOrderCards looks up the printing chosen in Archidekt and remembers the deck entry, for later updates', () => {
    const swamp = archidektToOrderCards({ url: 'deck', data: [DeckData.MainBoard] }, archidekt).find(({ card }) => card.name === 'Swamp')!;
    const entry = archidektCard(archidekt, 'Swamp');

    assert.equal(swamp.source.scryfall_id, entry.card.uid);
    assert.equal(swamp.source.set, entry.card.edition.editioncode);
    assert.deepEqual(swamp.card.imported, { moxfieldId: String(entry.id), quantity: 5 });
});

test('importDeck adds the tokens Scryfall relates to the cards of an Archidekt deck, once each and none the deck has already', async t => {
    const ORC_ARMY = '00000000-0000-4000-8000-000000000001';
    const uid = (name: string) => archidektCard(archidekt, name).card.uid;
    const part = (id: string, component: string, name: string) => ({ object: 'related_card', id, component, name, type_line: `Token Creature — ${name}` });
    const related: Record<string, unknown[]> = {
        [uid('Sauron, the Dark Lord')]: [part(ORC_ARMY, 'token', 'Orc Army'), part('00000000-0000-4000-8000-000000000002', 'combo_piece', 'The Ring')],
        [uid('Baba Lysaga, Night Witch')]: [part(ORC_ARMY, 'token', 'Orc Army'), part(uid('Boo'), 'token', 'Boo')]
    };
    const requested: string[][] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        if (url === 'https://archidekt.com/api/decks/17558445/') return Response.json(archidekt);
        const ids = (JSON.parse(String(init!.body)) as { identifiers: { id: string }[] }).identifiers.map(identifier => identifier.id);
        requested.push(ids);
        return Response.json({ data: ids.map(id => ({ id, name: id, set: 'tst', collector_number: '1', lang: 'en', all_parts: related[id] })) });
    });

    const { name, cards } = await importDeck({ url: 'https://archidekt.com/decks/17558445/sauron', data: [DeckData.MainBoard, DeckData.Tokens] }, PlaywrightChannel.Chrome, undefined);

    assert.equal(name, 'Sauron Nazgûl Discard');
    assert.deepEqual(cards.filter(card => card.board === 'tokens').map(card => [card.name, card.isToken, card.quantity, card.printing?.id]), [
        ['Boo', true, 1, uid('Boo')],
        ['Orc Army', true, 1, ORC_ARMY]
    ]);
    assert.deepEqual(requested[1], [ORC_ARMY]);
});

const scryfallPrinting = (id: string, lang: string, extra: Record<string, unknown> = {}) =>
    ({ id, name: `Card ${id}`, set: 'tst', collector_number: id, lang, full_art: false, frame: '2015', type_line: 'Artifact', layout: 'normal', ...extra });

test('translatePrintings looks up every printing once in the language and names the cards Scryfall has none or no scan for', async t => {
    const asked: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        asked.push(url);
        const number = url.split('/').at(-2)!;
        if (number === 'promo') return new Response('{"object":"error"}', { status: 404 });
        return Response.json(scryfallPrinting(`${number}-de`, 'de', { image_status: number === 'blank' ? 'placeholder' : 'lowres' }));
    });
    const card = (id: string, printingId: string, lang = 'en') =>
        ({ id, deck: 'deck', board: 'mainboard', name: `Card ${printingId}`, quantity: 1, isToken: false, excluded: false, printing: scryfallPrinting(printingId, lang) });

    const { printings, notes } = await translatePrintings(
        [card('a', 'sol'), card('b', 'sol'), card('c', 'promo'), card('d', 'blank'), card('e', 'bolt-de', 'de')], 'de');

    assert.deepEqual(Object.fromEntries(Object.entries(printings).map(([id, printing]) => [id, [printing.id, printing.lang]])), { sol: ['sol-de', 'de'] });
    assert.deepEqual(asked, ['sol', 'promo', 'blank'].map(number => `https://api.scryfall.com/cards/tst/${number}/de`));
    assert.deepEqual(notes, ['2 cards have no German printing on Scryfall and stay as they are: Card promo, Card blank.']);
});

test('importDeck in a language gives the cards their printings in it, so an update may change them again', async t => {
    t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        if (url === 'https://archidekt.com/api/decks/17558445/') return Response.json(archidekt);
        if (url.startsWith('https://api.scryfall.com/cards/tst/')) return Response.json(scryfallPrinting(`${url.split('/').at(-2)}-fr`, 'fr'));
        const ids = (JSON.parse(String(init!.body)) as { identifiers: { id: string }[] }).identifiers.map(identifier => identifier.id);
        return Response.json({ data: ids.map(id => scryfallPrinting(id, 'en')) });
    });

    const { cards, notes } = await importDeck({ url: 'https://archidekt.com/decks/17558445/sauron', data: [DeckData.MainBoard] }, PlaywrightChannel.Chrome, 'fr');

    assert.ok(cards.length > 0);
    assert.ok(cards.every(card => card.printing?.lang === 'fr' && card.imported?.printingId === card.printing.id));
    assert.deepEqual(notes, []);
});

test('importDeck takes a Sorcery deck with its avatar and the chosen boards in the printings it names, from the image folder of sorcerytcg.com', async t => {
    const entry = (id: string, board: string, quantity: number, name: string, slug: string) => ({ id, board, quantity, card: { name }, printing: { slug } });
    const decklist = [
        entry('e1', 'Main', 1, 'Arid Desert', '002-arid_desert-b-s'), entry('e2', 'Maybeboard', 3, 'Namira Cheetah', '008-namira_cheetah-pd-s'),
        entry('e3', 'Collection', 1, 'Detonate', '006-detonate-b-s'), entry('e4', 'Avatar', 1, 'Pathfinder', '001-pathfinder-b-s'),
        entry('e5', 'Main', 3, 'Redmane Hyena', '006-redmane_hyena-b-f'), entry('e6', 'Main', 2, 'Lost Card', '009-lost_card-b-s')
    ];
    const files = ['001-pathfinder-b-s', '002-arid_desert-b-s', '001-arid_desert-b-s', '001-arid_desert-b-f', '006-redmane_hyena-b-s', '006-detonate-b-s', '008-namira_cheetah-pd-s'];
    const folder = files.map(slug => `<div class="flip-entry" id="entry-drive-${slug}" tabindex="0" role="link"><div class="flip-entry-info"><a href="#"><div class="flip-entry-title">${slug}.png</div></a></div></div>`).join('');
    const printing = (slug: string, finish = 'Standard') => ({ slug, meta: { finish } });
    const catalog = [
        { name: 'Arid Desert', printings: [printing('002-arid_desert-b-s'), printing('002-arid_desert-b-f', 'Foil'), printing('001-arid_desert-b-s'), printing('001-arid_desert-b-f', 'Foil'), printing('009-arid_desert-b-s')] },
        { name: 'Redmane Hyena', printings: [printing('006-redmane_hyena-b-s'), printing('006-redmane_hyena-b-f', 'Foil')] }
    ];
    const asked: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        asked.push(url.replace(/\?.*/, ''));
        if (url.startsWith('https://sorcerytcg.com/api/trpc/deck.get?input=')) {
            assert.deepEqual(JSON.parse(decodeURIComponent(url.split('input=')[1]!)), { json: { id: 'cmk48tpsx1q270afmnko5eaew' } });
            return Response.json({ result: { data: { json: { name: 'PR Nightmare', decklist } } } });
        }
        if (url.startsWith('https://drive.google.com/embeddedfolderview?id=')) return new Response(`<div class="flip-entries">${folder}</div>`);
        if (url === 'https://api.sorcerytcg.com/api/cards') return Response.json(catalog);
        return new Response('', { status: 404 });
    });

    const { name, cards, notes } = await importDeck({ url: 'https://curiosa.io/decks/cmk48tpsx1q270afmnko5eaew', data: [DeckData.MainBoard, DeckData.SideBoard] }, PlaywrightChannel.Chrome, undefined);

    assert.equal(name, 'PR Nightmare');
    assert.deepEqual(cards.map(card => [card.name, card.board, card.quantity, card.tcgCard?.id, card.imported?.moxfieldId]), [
        ['Pathfinder', 'avatar', 1, '001-pathfinder-b-s', 'e4'],
        ['Arid Desert', 'mainboard', 1, '002-arid_desert-b-s', 'e1'],
        ['Redmane Hyena', 'mainboard', 3, '006-redmane_hyena-b-s', 'e5'],
        ['Detonate', 'collection', 1, '006-detonate-b-s', 'e3']
    ]);
    assert.equal(cards[0]!.tcgCard?.image, 'https://drive.google.com/uc?export=download&id=drive-001-pathfinder-b-s');
    assert.deepEqual(notes, ['Redmane Hyena 006-redmane_hyena-b-f has no image and prints as 006-redmane_hyena-b-s.', 'sorcerytcg.com has no image of Lost Card.']);

    // The other printings leave out the foils and those without an image; the folder and the cards are loaded once.
    assert.deepEqual((await searchTcgCards('sorcery', 'arid desert', 'en')).map(card => card.id), ['002-arid_desert-b-s', '001-arid_desert-b-s']);
    assert.deepEqual(asked, ['https://sorcerytcg.com/api/trpc/deck.get', 'https://drive.google.com/embeddedfolderview', 'https://api.sorcerytcg.com/api/cards']);
});
