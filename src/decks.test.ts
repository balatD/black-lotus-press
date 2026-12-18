import { test } from "node:test";
import assert from "node:assert/strict";
import {
    addDeckCards, addDeckTokens, type CardFacts, cardGroup, type DeckBoard, type DeckCard, deckCards, type DeckFormat, deckProblems, deckStats, dropUnmadeTokens, missingTokens,
    moveDeckCard, withTokenFacts
} from "./decks.js";
import type { OrderCard, ScryfallCard } from "./model.js";

function entry(name: string, quantity: number, board: DeckBoard = 'mainboard', facts: Partial<CardFacts> = {}, printing: Partial<ScryfallCard> = {}): DeckCard {
    return {
        id: `${board}-${name}`, board, quantity,
        printing: { id: `p-${name}`, name, set: 'tst', collector_number: '1', lang: 'en', full_art: false, frame: '2015', type_line: 'Instant', layout: 'normal', ...printing },
        facts: { cmc: 1, manaCost: '{R}', colors: ['R'], colorIdentity: ['R'], legalities: { modern: 'legal', commander: 'legal', vintage: 'legal' }, ...facts }
    };
}

const land = (name: string, quantity: number, typeLine = 'Basic Land — Mountain') =>
    entry(name, quantity, 'mainboard', { cmc: 0, manaCost: '', colors: [], colorIdentity: [] }, { type_line: typeLine });

function deck(format: DeckFormat | undefined, ...cards: DeckCard[]): [DeckFormat | undefined, DeckCard[]] {
    return [format, cards];
}

test('cardGroup groups by the front face, lands before creatures and creatures before the other types', () => {
    assert.equal(cardGroup('Artifact Creature — Golem'), 'Creature');
    assert.equal(cardGroup('Land Creature — Forest Dryad'), 'Land');
    assert.equal(cardGroup('Artifact Land'), 'Land');
    assert.equal(cardGroup('Kindred Instant — Faerie'), 'Instant');
    assert.equal(cardGroup('Sorcery // Land'), 'Sorcery');
    assert.equal(cardGroup('Legendary Planeswalker — Jace'), 'Planeswalker');
    assert.equal(cardGroup('Conspiracy'), 'Other');
});

test('deckStats counts the copies of the commanders and the main board by mana value and colour, without the lands', () => {
    const stats = deckStats([
        entry('Commander', 1, 'commanders', { cmc: 4, colors: ['U', 'R'] }),
        entry('Bolt', 4), entry('Ugin', 1, 'mainboard', { cmc: 8, colors: [] }), entry('Side', 3, 'sideboard'), land('Mountain', 20)]);

    assert.deepEqual(stats.curve, [0, 4, 0, 0, 1, 0, 0, 1]);
    assert.deepEqual(stats.colors, { W: 0, U: 1, B: 0, R: 5, G: 0, C: 1 });
});

test('deckProblems checks nothing for a deck without a format', () => {
    assert.deepEqual(deckProblems(...deck(undefined, entry('Bolt', 9))), []);
});

test('deckProblems names banned and not legal cards, and more copies than the format allows across the boards and printings', () => {
    const problems = deckProblems(...deck('modern',
        entry('Bolt', 4), { ...entry('Bolt', 1, 'sideboard'), printing: { ...entry('Bolt', 1).printing, id: 'other-bolt' } },
        entry('Ring', 1, 'mainboard', { legalities: { modern: 'banned' } }), entry('Drain', 1, 'mainboard', { legalities: { modern: 'not_legal' } }),
        entry('Considered', 9, 'maybeboard', { legalities: { modern: 'banned' } }),
        land('Mountain', 30), land('Wastes', 10, 'Basic Land'), entry('Rats', 12, 'mainboard', { copyLimit: 'any' }), entry('Dwarves', 8, 'mainboard', { copyLimit: 7 })));

    assert.deepEqual(problems.map(problem => problem.message), [
        'Modern allows 4 copies of Bolt, the deck has 5.',
        'Ring is banned in Modern.',
        'Drain is not legal in Modern.',
        'Modern allows 7 copies of Dwarves, the deck has 8.'
    ]);
    assert.deepEqual(problems[0]!.cards, ['mainboard-Bolt', 'sideboard-Bolt']);
});

test('deckProblems allows one copy of a card restricted in Vintage', () => {
    const problems = deckProblems(...deck('vintage', entry('Lotus', 2, 'mainboard', { legalities: { vintage: 'restricted' } }), land('Island', 58)));

    assert.deepEqual(problems.map(problem => problem.message), ['Vintage allows one copy of Lotus, the deck has 2.']);
});

test('deckProblems asks constructed decks for 60 cards in the main board and at most 15 in the sideboard', () => {
    const problems = deckProblems(...deck('modern', land('Mountain', 50), entry('Bolt', 4, 'sideboard'), entry('Shock', 4, 'sideboard'), entry('Smash', 4, 'sideboard'), entry('Blast', 4, 'sideboard')));

    assert.deepEqual(problems.map(problem => problem.message), [
        'Modern decks have at least 60 cards in the main board, this one has 50.',
        'Modern allows 15 cards in the sideboard, this one has 16.'
    ]);
});

test('deckProblems asks Commander decks for a commander, 100 cards with it, one copy of each card and the colours of the commander, and leaves the sideboard out', () => {
    assert.deepEqual(deckProblems(...deck('commander', land('Mountain', 100))).map(problem => problem.message), ['Commander decks need a commander.']);

    const problems = deckProblems(...deck('commander',
        entry('Krenko', 1, 'commanders', { colorIdentity: ['R'] }),
        entry('Bolt', 2), entry('Counterspell', 1, 'mainboard', { colorIdentity: ['U'] }), entry('Kept aside', 2, 'sideboard', { colorIdentity: ['U'], legalities: { commander: 'banned' } }),
        land('Mountain', 95)));

    assert.deepEqual(problems.map(problem => problem.message), [
        'Commander allows one copy of Bolt, the deck has 2.',
        'Commander decks have exactly 100 cards with the commander, this one has 99.',
        'Counterspell is outside the colours of the commander.'
    ]);
    assert.deepEqual(problems[2]!.cards, ['mainboard-Counterspell']);
});

test('deckProblems takes the colours of both of two commanders, and names a third', () => {
    const blue = (name: string) => entry(name, 1, 'commanders', { colorIdentity: ['U'] });
    const problems = deckProblems(...deck('commander', entry('Red', 1, 'commanders'), blue('Blue'), entry('Counterspell', 1, 'mainboard', { colorIdentity: ['U'] }), land('Island', 97)));
    assert.deepEqual(problems, []);

    assert.deepEqual(deckProblems(...deck('commander', entry('Red', 1, 'commanders'), blue('Blue'), blue('Third'), land('Island', 97))).map(problem => problem.message),
        ['A Commander deck has one or two commanders, this one has 3.']);
});

function orderCard(id: string, deck: string, extra: Partial<OrderCard> = {}): OrderCard {
    return { id, deck, board: 'mainboard', name: id, quantity: 1, isToken: false, excluded: false, ...extra };
}

test('addDeckCards adds copies of a printing to the same board, and puts the other cards after the last card of the deck in the print order', () => {
    const bolt = entry('Bolt', 2);
    const cards = [orderCard('bolt', 'built:1', { printing: bolt.printing, facts: bolt.facts, quantity: 2 }), orderCard('other', 'https://moxfield.com/decks/x')];

    const added = addDeckCards(cards, 'built:1', [{ ...bolt, board: 'mainboard', quantity: 2 }, { ...bolt, board: 'sideboard', quantity: 1 }, { ...entry('Goblin', 1), board: 'tokens', quantity: 1 }]);

    assert.deepEqual(added.map(card => [card.deck, card.board, card.name, card.quantity, card.isToken]), [
        ['built:1', 'mainboard', 'bolt', 4, false], ['built:1', 'sideboard', 'Bolt', 1, false], ['built:1', 'tokens', 'Goblin', 1, true], ['https://moxfield.com/decks/x', 'mainboard', 'other', 1, false]
    ]);
    assert.deepEqual(deckCards(added, 'built:1').map(card => card.facts.manaCost), ['{R}', '{R}', '{R}']);
    assert.equal(addDeckCards([], 'built:1', [{ ...bolt, board: 'mainboard', quantity: 1 }])[0]!.facts?.cmc, 1);
});

test('moveDeckCard puts a card on another board, where the copies of the same printing take it in', () => {
    const bolt = entry('Bolt', 1).printing;
    const cards = [orderCard('a', 'built:1', { printing: bolt, quantity: 2, adjustments: { brightness: 1.2, contrast: 1 } }), orderCard('b', 'built:1', { printing: bolt, board: 'sideboard' })];

    assert.deepEqual(moveDeckCard(cards, 'a', 'tokens').map(card => [card.id, card.board, card.isToken, card.adjustments?.brightness]), [['a', 'tokens', true, 1.2], ['b', 'sideboard', false, undefined]]);
    assert.deepEqual(moveDeckCard(cards, 'a', 'sideboard').map(card => [card.id, card.board, card.quantity]), [['b', 'sideboard', 3]]);
});

const goblin = { id: 'goblin-1', name: 'Goblin' };

function token(id: string, name: string) {
    return entry(name, 1, 'tokens', { tokens: [] }, { id, type_line: `Token Creature — ${name}`, layout: 'token' });
}

test('missingTokens names the tokens the cards make once each, but the printings the deck has already', () => {
    const cards = [orderCard('krenko', 'built:1'), orderCard('treasure', 'built:1', { board: 'tokens', isToken: true, name: 'Treasure', printing: token('treasure-1', 'Treasure').printing }),
        orderCard('soldier', 'https://moxfield.com/decks/x', { board: 'tokens', isToken: true, name: 'Soldier', printing: token('soldier-1', 'Soldier').printing })];

    assert.deepEqual(missingTokens(cards, 'built:1', [goblin, goblin, { id: 'treasure-1', name: 'Treasure' }, { id: 'soldier-1', name: 'Soldier' }]),
        [goblin, { id: 'soldier-1', name: 'Soldier' }]);
});

test('addDeckTokens adds one of each token the deck lacks after its last card, marked as one that came with the cards, but no other printing of a token it has', () => {
    const elemental = (id: string, oracle: string) => ({ ...token(id, 'Elemental'), printing: { ...token(id, 'Elemental').printing, oracle_id: oracle } });
    const cards = [orderCard('krenko', 'built:1'), orderCard('small', 'built:1', { board: 'tokens', isToken: true, name: 'Elemental', printing: elemental('elemental-1', 'small-elemental').printing }),
        orderCard('other', 'https://moxfield.com/decks/x')];

    const added = addDeckTokens(cards, 'built:1', [token('goblin-1', 'Goblin'), token('goblin-1', 'Goblin'), elemental('elemental-2', 'small-elemental'), elemental('elemental-3', 'big-elemental')]);

    assert.deepEqual(added.map(card => [card.deck, card.board, card.name, card.printing?.id, card.isToken, card.imported?.moxfieldId]), [
        ['built:1', 'mainboard', 'krenko', undefined, false, undefined], ['built:1', 'tokens', 'Elemental', 'elemental-1', true, undefined],
        ['built:1', 'tokens', 'Goblin', 'goblin-1', true, 'goblin-1'], ['built:1', 'tokens', 'Elemental', 'elemental-3', true, 'elemental-3'],
        ['https://moxfield.com/decks/x', 'mainboard', 'other', undefined, false, undefined]
    ]);
});

test('dropUnmadeTokens takes out the tokens that came with cards no card of the deck makes any longer, and keeps the tokens added by hand', () => {
    const made = (id: string, tokens: { id: string, name: string }[]) => orderCard(id, 'built:1', { facts: { ...entry(id, 1).facts, tokens } });
    const came = (id: string, name: string) => orderCard(id, 'built:1', { board: 'tokens', isToken: true, name, imported: { moxfieldId: id, quantity: 1 } });
    const cards = [made('beetleback', [{ id: 'goblin-2', name: 'Goblin' }]), made('pia', [{ id: 'thopter-1', name: 'Thopter' }]),
        came('goblin-1', 'Goblin'), came('treasure-1', 'Treasure'), came('thopter-1', 'Thopter'), orderCard('clue', 'built:1', { board: 'tokens', isToken: true, name: 'Clue' })];

    assert.deepEqual(dropUnmadeTokens(cards, 'built:1').map(card => card.id), ['beetleback', 'pia', 'goblin-1', 'thopter-1', 'clue']);
});

test('withTokenFacts gives cards added before the tokens were kept the tokens of their printing looked up again', () => {
    const old = orderCard('krenko', 'built:1', { printing: entry('Krenko', 1).printing, facts: entry('Krenko', 1).facts });
    const known = orderCard('bolt', 'built:1', { printing: entry('Bolt', 1).printing, facts: { ...entry('Bolt', 1).facts, tokens: [] } });
    const found = [{ ...entry('Krenko', 1), facts: { ...entry('Krenko', 1).facts, tokens: [goblin] } }, { ...entry('Bolt', 1), facts: { ...entry('Bolt', 1).facts, tokens: [goblin] } }];

    assert.deepEqual(withTokenFacts([old, known], 'built:1', found).map(card => card.facts?.tokens), [[goblin], []]);
});
