import { DeckData, type OrderCard, type ScryfallCard } from "./model.js";

// What the deck builder needs of a card beyond its printing, the same for all its printings.
export interface CardFacts {
    cmc: number;
    manaCost: string;
    colors: string[];
    colorIdentity: string[];
    // Scryfall's legality per format: 'legal', 'not_legal', 'restricted' or 'banned'.
    legalities: Record<string, string>;
    // Cards that say how many copies a deck can have, whatever the format allows.
    copyLimit?: number | 'any';
}

export interface FoundCard {
    printing: ScryfallCard;
    facts: CardFacts;
}

export type DeckBoard = 'commanders' | 'companions' | `${DeckData.MainBoard | DeckData.SideBoard | DeckData.Considering | DeckData.Tokens}`;

// The boards of a deck built in an order. Everything in it prints, so it has no maybeboard.
export const DECK_BOARDS: [DeckBoard, string][] = [
    ['commanders', 'Commander'], ['companions', 'Companion'], [DeckData.MainBoard, 'Main board'], [DeckData.SideBoard, 'Sideboard'], [DeckData.Tokens, 'Tokens']
];

// A card of a pasted list, as Scryfall has it.
export interface DeckEntry extends FoundCard {
    board: DeckBoard;
    quantity: number;
}

// A card of a deck built in an order: one of the order's cards, with its printing and facts.
export type DeckCard = Pick<OrderCard, 'id' | 'board' | 'quantity'> & FoundCard;

export type DeckFormat = 'commander' | 'standard' | 'pioneer' | 'modern' | 'legacy' | 'vintage' | 'pauper';

export const DECK_FORMATS: [DeckFormat, string][] = [
    ['commander', 'Commander'], ['standard', 'Standard'], ['pioneer', 'Pioneer'], ['modern', 'Modern'], ['legacy', 'Legacy'], ['vintage', 'Vintage'], ['pauper', 'Pauper']
];

export function deckCards(cards: OrderCard[], deckUrl: string): DeckCard[] {
    return cards.filter((card): card is OrderCard & FoundCard => card.deck === deckUrl && card.printing !== undefined && card.facts !== undefined);
}

export const CARD_GROUPS = ['Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land', 'Other'] as const;
export type CardGroup = typeof CARD_GROUPS[number];

// Lands that are creatures or artifacts count as lands, as they take the land drop.
const GROUP_ORDER: CardGroup[] = ['Land', 'Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment'];

// By the front face, so a spell that is a land on its back stays a spell.
export function cardGroup(typeLine: string): CardGroup {
    const front = typeLine.split(' // ')[0]!;
    return GROUP_ORDER.find(group => new RegExp(`\\b${group}\\b`).test(front)) ?? 'Other';
}

export const COLORS = ['W', 'U', 'B', 'R', 'G', 'C'] as const;

export interface DeckStats {
    // Copies by mana value, the last for 7 and more.
    curve: number[];
    // Copies per colour, colourless as C.
    colors: Record<typeof COLORS[number], number>;
}

// Of the commanders and the main board, without the lands.
export function deckStats(cards: DeckCard[]): DeckStats {
    const curve = Array<number>(8).fill(0);
    const colors = Object.fromEntries(COLORS.map(color => [color, 0])) as DeckStats['colors'];
    for (const card of cards) {
        if ((card.board !== 'commanders' && card.board !== DeckData.MainBoard) || cardGroup(card.printing.type_line) === 'Land') continue;
        curve[Math.min(7, Math.floor(card.facts.cmc))]! += card.quantity;
        for (const color of card.facts.colors.length > 0 ? card.facts.colors : ['C']) {
            if (color in colors) colors[color as keyof DeckStats['colors']] += card.quantity;
        }
    }
    return { curve, colors };
}

export interface DeckProblem {
    // The cards the problem is about; none for the deck as a whole.
    cards: string[];
    message: string;
}

// A Commander deck has no sideboard; cards kept there are not part of it.
const PLAYED: Record<'commander' | 'constructed', string[]> = {
    commander: ['commanders', 'companions', DeckData.MainBoard],
    constructed: ['commanders', 'companions', DeckData.MainBoard, DeckData.SideBoard]
};

function copies(cards: DeckCard[]) {
    return cards.reduce((total, card) => total + card.quantity, 0);
}

function isBasicLand(printing: ScryfallCard) {
    return /\bBasic\b.*\bLand\b/.test(printing.type_line.split(' // ')[0]!);
}

// Against the format: the legality and copies of every card, the size of the deck and, in Commander, the colours. Without a format nothing is checked.
export function deckProblems(format: DeckFormat | undefined, cards: DeckCard[]): DeckProblem[] {
    if (!format) return [];
    const formatName = DECK_FORMATS.find(([key]) => key === format)![1];
    const played = cards.filter(card => PLAYED[format === 'commander' ? 'commander' : 'constructed'].includes(card.board));
    const problems: DeckProblem[] = [];

    const byName = new Map<string, DeckCard[]>();
    for (const card of played) byName.set(card.printing.name, [...byName.get(card.printing.name) ?? [], card]);
    for (const [name, named] of byName) {
        const ids = named.map(card => card.id);
        const { legalities, copyLimit } = named[0]!.facts;
        const legality = legalities[format];
        if (legality === 'banned') problems.push({ cards: ids, message: `${name} is banned in ${formatName}.` });
        else if (legality === 'not_legal') problems.push({ cards: ids, message: `${name} is not legal in ${formatName}.` });

        const limit = legality === 'restricted' ? 1
            : isBasicLand(named[0]!.printing) || copyLimit === 'any' ? Infinity
                : copyLimit ?? (format === 'commander' ? 1 : 4);
        const count = copies(named);
        if (count > limit) problems.push({ cards: ids, message: `${formatName} allows ${limit === 1 ? 'one copy' : `${limit} copies`} of ${name}, the deck has ${count}.` });
    }

    const board = (name: string) => cards.filter(card => card.board === name);
    if (format === 'commander') {
        const commanders = board('commanders');
        const count = copies(commanders);
        if (count === 0) problems.push({ cards: [], message: 'Commander decks need a commander.' });
        else if (count > 2) problems.push({ cards: commanders.map(card => card.id), message: `A Commander deck has one or two commanders, this one has ${count}.` });
        const size = count + copies(board(DeckData.MainBoard));
        if (size !== 100) problems.push({ cards: [], message: `Commander decks have exactly 100 cards with the commander, this one has ${size}.` });

        if (count > 0) {
            const identity = new Set(commanders.flatMap(card => card.facts.colorIdentity));
            for (const card of [...board(DeckData.MainBoard), ...board('companions')]) {
                if (card.facts.colorIdentity.some(color => !identity.has(color))) {
                    problems.push({ cards: [card.id], message: `${card.printing.name} is outside the colours of the commander.` });
                }
            }
        }
    } else {
        const main = copies(board(DeckData.MainBoard));
        if (main < 60) problems.push({ cards: [], message: `${formatName} decks have at least 60 cards in the main board, this one has ${main}.` });
        const side = copies(board(DeckData.SideBoard));
        if (side > 15) problems.push({ cards: [], message: `${formatName} allows 15 cards in the sideboard, this one has ${side}.` });
    }
    return problems;
}

// Copies of a printing the board has already join it; other cards come after the last card of the deck, which so stays together in the print order.
export function addDeckCards(cards: OrderCard[], deckUrl: string, added: DeckEntry[]): OrderCard[] {
    const result = [...cards];
    for (const entry of added) {
        const index = result.findIndex(card => card.deck === deckUrl && card.board === entry.board && card.printing?.id === entry.printing.id);
        if (index !== -1) {
            result[index] = { ...result[index]!, quantity: result[index]!.quantity + entry.quantity };
            continue;
        }
        const last = result.findLastIndex(card => card.deck === deckUrl);
        result.splice(last === -1 ? result.length : last + 1, 0, {
            id: crypto.randomUUID(), deck: deckUrl, board: entry.board, name: entry.printing.name, quantity: entry.quantity, isToken: entry.board === DeckData.Tokens,
            excluded: false, printing: entry.printing, facts: entry.facts
        });
    }
    return result;
}

// On a board that has the printing already, the copies join it.
export function moveDeckCard(cards: OrderCard[], id: string, board: DeckBoard): OrderCard[] {
    const card = cards.find(candidate => candidate.id === id);
    if (!card) return cards;
    const target = cards.find(other => other !== card && other.deck === card.deck && other.board === board && other.printing?.id === card.printing?.id);
    if (target) return cards.filter(other => other !== card).map(other => other === target ? { ...other, quantity: other.quantity + card.quantity } : other);
    return cards.map(other => other === card ? { ...card, board, isToken: board === DeckData.Tokens } : other);
}
