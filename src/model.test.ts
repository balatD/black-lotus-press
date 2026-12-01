import { test } from "node:test";
import assert from "node:assert/strict";
import { changePrinting, chooseMpcfillImage, DeckData, deckSite, DefaultOrder, isArchidektDeckUrl, isMoxfieldDeckUrl, isSorceryDeckUrl, isValidOrderName, type OrderCard, packsToSkip, printsAt, replaceDeckCards, type ScryfallCard, switchPrintings, updateDeckCards, type UploadedGame, withDecks } from "./model.js";

function card(id: string, deck: string): OrderCard {
    return { id, deck, board: 'mainboard', name: id, quantity: 1, isToken: false, excluded: false };
}

test('replaceDeckCards keeps the position of the replaced deck', () => {
    const cards = [card('a1', 'A'), card('b1', 'B'), card('b2', 'B'), card('c1', 'C')];

    const result = replaceDeckCards(cards, 'B', [card('b3', 'B')]);

    assert.deepEqual(result.map(c => c.id), ['a1', 'b3', 'c1']);
});

test('replaceDeckCards appends a deck that has no cards yet', () => {
    const result = replaceDeckCards([card('a1', 'A')], 'B', [card('b1', 'B'), card('b2', 'B')]);

    assert.deepEqual(result.map(c => c.id), ['a1', 'b1', 'b2']);
});

test('replaceDeckCards keeps edits that moved other cards between the deck entries', () => {
    const cards = [card('b1', 'B'), card('a1', 'A'), card('b2', 'B')];

    const result = replaceDeckCards(cards, 'B', [card('b3', 'B')]);

    assert.deepEqual(result.map(c => c.id), ['b3', 'a1']);
});

test('isMoxfieldDeckUrl accepts deck links with and without protocol', () => {
    assert.ok(isMoxfieldDeckUrl('https://moxfield.com/decks/L8IJ1yboeU6dqoNqE-78Tw'));
    assert.ok(isMoxfieldDeckUrl('moxfield.com/decks/L8IJ1yboeU6dqoNqE-78Tw'));
    assert.ok(!isMoxfieldDeckUrl('https://archidekt.com/decks/123'));
    assert.ok(!isMoxfieldDeckUrl('not a url'));
});

test('isArchidektDeckUrl accepts deck links with and without protocol or www', () => {
    assert.ok(isArchidektDeckUrl('https://archidekt.com/decks/17558445/sauron_nazgul_discard'));
    assert.ok(isArchidektDeckUrl('archidekt.com/decks/17558445'));
    assert.ok(isArchidektDeckUrl('https://www.archidekt.com/decks/17558445/sauron'));
    assert.ok(!isArchidektDeckUrl('https://archidekt.com/decks/sauron'));
    assert.ok(!isArchidektDeckUrl('https://moxfield.com/decks/17558445'));
});

test('deckSite names the site a deck is imported from', () => {
    assert.equal(deckSite('https://moxfield.com/decks/L8IJ1yboeU6dqoNqE-78Tw'), 'Moxfield');
    assert.equal(deckSite('https://archidekt.com/decks/17558445'), 'Archidekt');
    assert.equal(deckSite('https://sorcerytcg.com/decks/cmk48tpsx1q270afmnko5eaew'), 'sorcerytcg.com');
});

test('isSorceryDeckUrl accepts deck links of sorcerytcg.com and of curiosa.io before it', () => {
    assert.ok(isSorceryDeckUrl('https://sorcerytcg.com/decks/cmk48tpsx1q270afmnko5eaew'));
    assert.ok(isSorceryDeckUrl('curiosa.io/decks/cmk48tpsx1q270afmnko5eaew/view'));
    assert.ok(isSorceryDeckUrl('https://www.curiosa.io/decks/cmk48tpsx1q270afmnko5eaew'));
    assert.ok(!isSorceryDeckUrl('https://sorcerytcg.com/cards/arid_desert'));
    assert.ok(!isSorceryDeckUrl('https://moxfield.com/decks/cmk48tpsx1q270afmnko5eaew'));
});

test('isValidOrderName rejects names that are unsafe as file names', () => {
    assert.ok(isValidOrderName('sauron'));
    assert.ok(isValidOrderName('Sauron Deck 2'));
    for (const name of ['', '.', '..', 'a/b', 'a\\b', 'a:b', ' padded ']) {
        assert.ok(!isValidOrderName(name), name);
    }
});

test('withDecks keeps cards of unchanged decks and drops cards of changed or removed decks', () => {
    const order = {
        ...DefaultOrder,
        decks: [
            { url: 'A', data: [DeckData.MainBoard], name: 'Deck A' },
            { url: 'B', data: [DeckData.MainBoard] },
            { url: 'C', data: [DeckData.MainBoard] }
        ],
        cards: [card('a1', 'A'), card('b1', 'B'), card('c1', 'C')]
    };

    const result = withDecks(order, [
        { url: 'A', data: [DeckData.MainBoard] },
        { url: 'B', data: [DeckData.MainBoard, DeckData.Tokens] },
        { url: 'D', data: [DeckData.MainBoard] }
    ]);

    assert.deepEqual(result.cards.map(c => c.id), ['a1']);
    assert.deepEqual(result.decks.map(deck => deck.name ?? deck.url), ['Deck A', 'B', 'D']);
});

test('withDecks keeps the cards that belong to no deck, like tokens added in the app', () => {
    const order = { ...DefaultOrder, decks: [{ url: 'A', data: [DeckData.MainBoard] }], cards: [card('a1', 'A'), card('t1', '')] };

    const result = withDecks(order, [{ url: 'A', data: [DeckData.MainBoard, DeckData.Tokens] }]);

    assert.deepEqual(result.cards.map(c => c.id), ['t1']);
});

function imported(id: string, quantity: number, printingId = `${id}-print`): OrderCard {
    return { ...card(id, 'B'), quantity, printing: printing(printingId), imported: { moxfieldId: id, quantity, printingId } };
}

function printing(id: string): ScryfallCard {
    return { id, name: id, set: 'tst', collector_number: '1', lang: 'en', full_art: false, frame: '2015', type_line: 'Creature', layout: 'normal' };
}

test('updateDeckCards keeps local edits of cards that are still in the deck', () => {
    const local = { ...imported('sol', 1), id: 'local-sol', excluded: true, customImage: { front: 'own.png' }, adjustments: { brightness: 1.2, contrast: 1 } };

    const { cards, added, removed, changed } = updateDeckCards([local], 'B', [imported('sol', 1)]);

    assert.deepEqual(cards, [local]);
    assert.deepEqual([added, removed, changed], [0, 0, 0]);
});

test('updateDeckCards takes quantity changes from Moxfield unless only the local quantity was changed', () => {
    const untouched = imported('island', 5);
    const editedLocally = { ...imported('swamp', 4), quantity: 2 };
    const editedBoth = { ...imported('forest', 4), quantity: 2 };

    const { cards, changed } = updateDeckCards([untouched, editedLocally, editedBoth], 'B', [imported('island', 7), imported('swamp', 4), imported('forest', 6)]);

    assert.deepEqual(cards.map(c => [c.name, c.quantity, c.imported?.quantity]), [['island', 7, 7], ['swamp', 2, 4], ['forest', 6, 6]]);
    assert.equal(changed, 2);
});

test('updateDeckCards follows the Moxfield printing unless another printing was picked here', () => {
    const swapped = { ...imported('sol', 1), printing: printing('picked-here') };
    const untouched = imported('mox', 1);

    const { cards } = updateDeckCards([swapped, untouched], 'B', [imported('sol', 1, 'new-sol'), imported('mox', 1, 'new-mox')]);

    assert.deepEqual(cards.map(c => c.printing?.id), ['picked-here', 'new-mox']);
});

test('updateDeckCards follows the artwork of a deck list unless another artwork was picked here', () => {
    const ygo = (id: string, art: number): OrderCard => ({ ...card(id, 'B'), tcgCard: { tcg: 'yugioh', id: art, image: `${art}.jpg` }, imported: { moxfieldId: id, quantity: 1, printingId: String(art) } });
    const swapped = { ...ygo('blue-eyes', 1), tcgCard: { tcg: 'yugioh' as const, id: 7, image: '7.jpg' } };

    const { cards, changed } = updateDeckCards([swapped, ygo('kuriboh', 2)], 'B', [ygo('blue-eyes', 3), ygo('kuriboh', 4)]);

    assert.deepEqual(cards.map(c => c.tcgCard?.id), [7, 4]);
    assert.equal(changed, 1);
});

test('printsAt lets Magic print at every shop and the other card games only at home', () => {
    assert.ok((['meinspiel', 'printerstudio', 'home'] as const).every(shop => printsAt('magic', shop)));
    assert.ok(printsAt('yugioh', 'home') && printsAt('pokemon', 'home'));
    assert.ok(!printsAt('yugioh', 'meinspiel') && !printsAt('pokemon', 'printerstudio'));
});

test('updateDeckCards removes cards that left the deck and adds new ones after the deck', () => {
    const order = [card('a1', 'A'), imported('stays', 1), imported('leaves', 1), card('c1', 'C')];

    const { cards, added, removed } = updateDeckCards(order, 'B', [imported('stays', 1), imported('new', 2)]);

    assert.deepEqual(cards.map(c => c.name), ['a1', 'stays', 'new', 'c1']);
    assert.deepEqual([added, removed], [1, 1]);
});

test('updateDeckCards matches cards imported before the update existed by board and name', () => {
    const legacy = { ...card('Sol Ring', 'B'), excluded: true, printing: printing('maybe-picked-here') };

    const { cards, added } = updateDeckCards([legacy], 'B', [{ ...imported('Sol Ring', 1), name: 'Sol Ring' }]);

    assert.equal(added, 0);
    assert.equal(cards[0]?.excluded, true);
    assert.equal(cards[0]?.printing?.id, 'maybe-picked-here', 'without import state a picked printing cannot be told apart, so it stays');
    assert.equal(cards[0]?.imported?.moxfieldId, 'Sol Ring');
});

const summary = (cards: OrderCard[]) => cards.map(c => `${c.quantity} ${c.name} ${c.printing?.id}`);

test('changePrinting splits the changed copies into their own entry right after the card', () => {
    const cards = [imported('island', 4, 'A'), imported('swamp', 1)];

    const result = changePrinting(cards, 'island', printing('B'), 1);

    assert.deepEqual(summary(result.cards), ['3 island A', '1 island B', '1 swamp swamp-print']);
    assert.equal(result.cards[0]!.id, 'island');
    assert.notEqual(result.cards[1]!.id, 'island');
    assert.equal(result.id, result.cards[1]!.id, 'the id of the entry the copies went to');
    assert.deepEqual(result.cards[1]!.imported, cards[0]!.imported, 'both entries stay tied to the Moxfield entry');
});

test('changePrinting moves copies to an entry of the same card that has the printing already', () => {
    const split = changePrinting([imported('island', 4, 'A')], 'island', printing('B'), 1);

    const more = changePrinting(split.cards, 'island', printing('B'), 2);
    assert.deepEqual(summary(more.cards), ['1 island A', '3 island B']);
    assert.equal(more.id, split.id);

    const all = changePrinting(more.cards, 'island', printing('B'), 1);
    assert.deepEqual(summary(all.cards), ['4 island B']);
    assert.equal(all.id, split.id);
});

test('changePrinting changes the card itself when all copies change and keeps switched off entries apart', () => {
    const all = changePrinting([imported('island', 2, 'A')], 'island', printing('B'), 2);
    assert.deepEqual(summary(all.cards), ['2 island B']);
    assert.equal(all.id, 'island');

    const same = changePrinting([imported('island', 2, 'A')], 'island', printing('A'), 1);
    assert.deepEqual(summary(same.cards), ['2 island A']);
    assert.equal(same.id, 'island');

    const off = { ...imported('island', 1, 'B'), id: 'off', excluded: true };
    assert.deepEqual(summary(changePrinting([imported('island', 2, 'A'), off], 'island', printing('B'), 1).cards), ['1 island A', '1 island B', '1 island B']);
});

test('changePrinting takes the MPC Autofill image away from the copies that change their printing', () => {
    const island = { ...imported('island', 3, 'A'), mpcfill: { front: 'drive-a' } };

    const split = changePrinting([island], 'island', printing('B'), 1).cards;
    assert.deepEqual(split.map(c => [c.quantity, c.printing?.id, c.mpcfill]), [[2, 'A', { front: 'drive-a' }], [1, 'B', undefined]]);

    const all = changePrinting([island], 'island', printing('B'), 3).cards;
    assert.deepEqual(all.map(c => [c.quantity, c.printing?.id, c.mpcfill]), [[3, 'B', undefined]]);
});

test('changePrinting does not move copies to an entry that has an MPC Autofill image', () => {
    const withImage = { ...imported('island', 1, 'B'), id: 'mpc', mpcfill: { front: 'drive-b' } };

    const result = changePrinting([imported('island', 2, 'A'), withImage], 'island', printing('B'), 1).cards;

    assert.deepEqual(result.map(c => [c.quantity, c.printing?.id, c.mpcfill?.front]), [[1, 'A', undefined], [1, 'B', undefined], [1, 'B', 'drive-b']]);
});

test('chooseMpcfillImage sets the image of a face and switches to the printing the image shows', () => {
    const card = { ...imported('dfc', 2, 'A'), mpcfill: { front: 'front-a' } };

    assert.deepEqual(chooseMpcfillImage(card, 'back', 'back-a', undefined).mpcfill, { front: 'front-a', back: 'back-a' });

    const switched = chooseMpcfillImage(card, 'back', 'back-b', printing('B'));
    assert.deepEqual([switched.printing?.id, switched.mpcfill], ['B', { back: 'back-b' }], 'the front image belonged to printing A');
});

test('switchPrintings gives the cards the printings for theirs and drops the images picked for the old ones', () => {
    const fromDeck = { ...imported('sol', 1), mpcfill: { front: 'drive-sol' } };
    const pickedHere = { ...imported('mox', 1), printing: printing('mox-picked') };
    const other = imported('bolt', 1);

    const cards = switchPrintings([fromDeck, pickedHere, other], { 'sol-print': printing('sol-de'), 'mox-picked': printing('mox-de') });

    assert.deepEqual(cards.map(c => [c.printing?.id, c.mpcfill, c.imported?.printingId]), [
        ['sol-de', undefined, 'sol-de'],
        ['mox-de', undefined, 'mox-print'],
        ['bolt-print', undefined, 'bolt-print']
    ]);
    assert.equal(cards[2], other);
});

test('updateDeckCards drops the MPC Autofill image when Moxfield changes the printing', () => {
    const kept = { ...imported('sol', 1), mpcfill: { front: 'drive-sol' } };
    const followed = { ...imported('mox', 1), mpcfill: { front: 'drive-mox' } };

    const { cards } = updateDeckCards([kept, followed], 'B', [imported('sol', 1), imported('mox', 1, 'new-mox')]);

    assert.deepEqual(cards.map(c => [c.printing?.id, c.mpcfill?.front]), [['sol-print', 'drive-sol'], ['new-mox', undefined]]);
});

test('updateDeckCards keeps the copies of a card split over several printings together', () => {
    const split = changePrinting([imported('island', 4, 'A')], 'island', printing('B'), 1).cards;

    const unchanged = updateDeckCards(split, 'B', [imported('island', 4, 'A')]);
    assert.deepEqual(summary(unchanged.cards), ['3 island A', '1 island B']);
    assert.deepEqual([unchanged.added, unchanged.removed, unchanged.changed], [0, 0, 0]);

    const more = updateDeckCards(split, 'B', [imported('island', 6, 'A')]);
    assert.deepEqual(summary(more.cards), ['5 island A', '1 island B']);
    assert.equal(more.changed, 1);

    const fewer = updateDeckCards(split, 'B', [imported('island', 2, 'A')]);
    assert.deepEqual(summary(fewer.cards), ['2 island A'], 'removed copies come off the last entries first');
});

test('packsToSkip goes on after the games of an upload that stopped, when the packs print the same and every game is saved', () => {
    const game = (id: number, saved = true): UploadedGame => ({ id, name: `sauron - Deck ${id}/3`, saved, url: `https://www.meinspiel.de/konfigurator/game/${id}` });
    const uploaded = (games: UploadedGame[], fingerprint?: string) => ({ at: '2026-10-22T10:00:00.000Z', games, ...(fingerprint ? { fingerprint } : {}) });

    assert.equal(packsToSkip(uploaded([game(1), game(2)], 'a1b2'), 3, 'a1b2'), 2);
    assert.equal(packsToSkip(uploaded([game(1), game(2), game(3)], 'a1b2'), 3, 'a1b2'), 0, 'every pack is uploaded');
    assert.equal(packsToSkip(uploaded([game(1)], 'a1b2'), 3, 'c3d4'), 0, 'the packs print something else');
    assert.equal(packsToSkip(uploaded([game(1, false)], 'a1b2'), 3, 'a1b2'), 0, 'a game is not saved in the account');
    assert.equal(packsToSkip(uploaded([game(1)]), 3, 'a1b2'), 0, 'uploaded before the fingerprint was kept');
    assert.equal(packsToSkip(undefined, 3, 'a1b2'), 0);
});
