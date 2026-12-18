import { type CSSProperties, type FormEvent, type MouseEvent, useEffect, useRef, useState } from "react";
import { ChartColumn, CircleCheck, CircleStop, ClipboardPaste, Ellipsis, LayoutGrid, List, Palette, Plus, Search, Trash, TriangleAlert, X } from "lucide-react";
import {
    addDeckCards, addDeckTokens, CARD_GROUPS, type CardGroup, cardGroup, COLORS, DECK_BOARDS, DECK_FORMATS, type DeckBoard, type DeckCard, deckCards, type DeckEntry, type DeckFormat,
    deckProblems, deckStats, dropUnmadeTokens, type FoundCard, missingTokens, moveDeckCard, withTokenFacts
} from "../../../../src/decks.js";
import { changePrinting, type DeckConfig, type Order, type ScryfallCard } from "../../../../src/model.js";
import { faceImageUris } from "../../../../src/pipeline/packs.js";
import { api, errorMessage, wasStopped } from "../api.js";
import { count } from "../format.js";
import { useProgress } from "../useProgress.js";
import { useStoredState } from "../useStoredState.js";
import { useTasks } from "../useTasks.js";
import { PrintingCandidates } from "./PrintingCandidates.js";
import { ProgressBar } from "./ProgressBar.js";

interface Props {
    order: Order;
    // The deck built in the order; its cards are the order's own.
    deck: DeckConfig;
    update(change: (order: Order) => Order): void;
    // Opens with the list to paste, for a deck made of one.
    pasteOnOpen: boolean;
    onRemove(): void;
}

const GROUP_NAMES: Record<CardGroup, string> = {
    Creature: 'Creatures', Planeswalker: 'Planeswalkers', Battle: 'Battles', Instant: 'Instants', Sorcery: 'Sorceries',
    Artifact: 'Artifacts', Enchantment: 'Enchantments', Land: 'Lands', Other: 'Other cards'
};

const COLOR_NAMES: Record<typeof COLORS[number], string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', C: 'Colourless' };

const LIST_EXAMPLE = 'Commander\n1 Krenko, Mob Boss (DDT) 52\n\nDeck\n4 Lightning Bolt\n1x Sol Ring (C21) 263\n\nSideboard\n2 Pyroblast';

type View = 'text' | 'stacks';

type DeckGroup = { key: string, title: string, cards: DeckCard[] };

function copies(cards: DeckCard[]) {
    return cards.reduce((total, card) => total + card.quantity, 0);
}

function formatName(format: DeckFormat) {
    return DECK_FORMATS.find(([key]) => key === format)![1];
}

// The commanders first, then the main board by card type, then the other boards, as Moxfield and Archidekt show a deck.
function deckGroups(cards: DeckCard[]): DeckGroup[] {
    const byName = (a: DeckCard, b: DeckCard) => a.printing.name.localeCompare(b.printing.name);
    return DECK_BOARDS.flatMap(([board, label]): DeckGroup[] => {
        const onBoard = cards.filter(card => card.board === board).sort(byName);
        if (board !== 'mainboard') return onBoard.length > 0 ? [{ key: board, title: label, cards: onBoard }] : [];
        return CARD_GROUPS
            .map(group => ({ key: group, title: GROUP_NAMES[group], cards: onBoard.filter(card => cardGroup(card.printing.type_line) === group) }))
            .filter(group => group.cards.length > 0);
    });
}

// The card the pointer is on, shown large next to it.
type Hovered = { printing: ScryfallCard, rect: DOMRect };

// A deck built in the order, laid out like Moxfield and Archidekt. Every change is a change of the order's cards, which the Cards and Print tabs show right away.
export function DeckBuilder({ order, deck, update, pasteOnOpen, onRemove }: Props) {
    // Typed here, so the deck keeps its last name while the field is empty.
    const [name, setName] = useState(deck.name ?? '');
    const [board, setBoard] = useState<DeckBoard>('mainboard');
    const [view, setView] = useStoredState<View>('deck-view', 'text');
    const [hovered, setHovered] = useState<Hovered>();
    const [changing, setChanging] = useState<string>();
    const [pasting, setPasting] = useState(pasteOnOpen);
    const [tokenError, setTokenError] = useState<string>();
    // The order's cards as they are now, for lookups that come back later.
    const latest = useRef(order.cards);
    latest.current = order.cards;
    const cards = deckCards(order.cards, deck.url);
    const problems = deckProblems(deck.format, cards);
    const stats = deckStats(cards);
    const groups = deckGroups(cards);
    const size = copies(cards.filter(card => card.board === 'commanders' || card.board === 'mainboard'));
    const changingCard = cards.find(card => card.id === changing);
    const cover = (cards.find(card => card.board === 'commanders') ?? cards.find(card => card.board === 'mainboard') ?? cards[0])?.printing;
    const art = cover && faceImageUris(cover, 'front');
    const identity = COLORS.filter(color => cards.some(card => (card.board === 'commanders' || card.board === 'mainboard') && card.facts.colorIdentity.includes(color)));
    const highest = Math.max(1, ...stats.curve);

    const setCards = (change: (cards: Order['cards']) => Order['cards']) => update(current => ({ ...current, cards: change(current.cards) }));
    const setDeck = (change: (deck: DeckConfig) => DeckConfig) => update(current => ({ ...current, decks: current.decks.map(other => other.url === deck.url ? change(other) : other) }));
    const hover = (printing: ScryfallCard) => (event: MouseEvent<HTMLElement>) => setHovered({ printing, rect: event.currentTarget.getBoundingClientRect() });

    function rename(value: string) {
        setName(value);
        if (value.trim() !== '') setDeck(current => ({ ...current, name: value.trim() }));
    }

    function setFormat(format: DeckFormat | '') {
        setDeck(({ format: _, ...rest }) => format ? { ...rest, format } : rest);
    }

    // Decks built before the tokens of their cards were kept get them now.
    useEffect(() => {
        const unknown = cards.filter(card => card.board !== 'tokens' && card.facts.tokens === undefined);
        if (unknown.length === 0) return;
        let closed = false;
        api.findCardsById(unknown.map(card => card.printing.id)).then(found => {
            if (closed) return;
            setCards(all => withTokenFacts(all, deck.url, found));
            return addTokens(found.flatMap(card => card.facts.tokens ?? []));
        }).catch(e => !closed && setTokenError(`The tokens of the cards could not be looked up: ${errorMessage(e)}`));
        return () => {
            closed = true;
        };
    }, []);

    // The tokens the cards make come along, as Moxfield and Archidekt list them; those the deck has already are not looked up.
    async function addTokens(made: { id: string, name: string }[]) {
        const missing = missingTokens(latest.current, deck.url, made);
        if (missing.length === 0) return;
        try {
            const found = await api.findCardsById(missing.map(token => token.id));
            setCards(all => addDeckTokens(all, deck.url, found));
        } catch (e) {
            setTokenError(`The tokens of the cards could not be looked up: ${errorMessage(e)}`);
        }
    }

    function add(card: FoundCard) {
        setCards(all => addDeckCards(all, deck.url, [{ ...card, board, quantity: 1 }]));
        if (board !== 'tokens') void addTokens(card.facts.tokens ?? []);
    }

    function addList(entries: DeckEntry[]) {
        setCards(all => addDeckCards(all, deck.url, entries));
        void addTokens(entries.filter(entry => entry.board !== 'tokens').flatMap(entry => entry.facts.tokens ?? []));
    }

    function setQuantity(id: string, quantity: number) {
        setCards(all => all.map(card => card.id === id ? { ...card, quantity: Math.max(1, quantity || 1) } : card));
    }

    function remove(id: string) {
        setHovered(undefined);
        setCards(all => dropUnmadeTokens(all.filter(card => card.id !== id), deck.url));
    }

    function confirmRemove() {
        if (cards.length === 0 || window.confirm(`Remove ${deck.name ?? 'the deck'} and its ${count(copies(cards), 'card')} from the order?`)) onRemove();
    }

    const issuesOf = (card: DeckCard) => problems.filter(problem => problem.cards.includes(card.id)).map(problem => problem.message);
    const warning = (issues: string[], className: string) =>
        issues.length > 0 && <span className={className} title={issues.join('\n')} role="img" aria-label={issues.join(' ')}><TriangleAlert/></span>;
    const menu = (card: DeckCard) => (
        <CardMenu card={card} onPrinting={() => setChanging(card.id)} onMove={to => setCards(all => moveDeckCard(all, card.id, to))} onRemove={() => remove(card.id)}/>
    );

    return (
        <section className="deck-builder" aria-label="Deck">
            <div className="deck-banner" style={art ? { '--art': `url("${art.art_crop}")` } as CSSProperties : undefined}>
                {art ? <img className="deck-banner-card" src={art.normal} alt={cover!.name}/> : <span className="deck-banner-card"/>}
                <div className="deck-banner-text">
                    <input className="deck-name" aria-label="Name of the deck" value={name} aria-invalid={name.trim() === ''}
                           onChange={e => rename(e.target.value)} onBlur={() => setName(deck.name ?? '')}/>
                    <div className="deck-facts">
                        <select aria-label="Format" value={deck.format ?? ''} onChange={e => setFormat(e.target.value as DeckFormat | '')}>
                            <option value="">No format</option>
                            {DECK_FORMATS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                        <span>{count(size, 'card')}{deck.format === 'commander' ? ' of 100' : deck.format ? ' of at least 60' : ''}</span>
                        <span className="mana-cost" aria-label={`Colours: ${identity.length > 0 ? identity.join('') : 'colourless'}`}>
                            {identity.map(color => <span key={color} className="mana" data-color={color}>{color}</span>)}
                        </span>
                        {deck.format && (problems.length > 0
                            ? <span className="badge warning with-icon"><TriangleAlert/>{count(problems.length, 'problem')}</span>
                            : <span className="badge own with-icon"><CircleCheck/>Legal in {formatName(deck.format)}</span>)}
                    </div>
                </div>
                <div className="deck-banner-actions">
                    <button onClick={() => setPasting(true)}><ClipboardPaste/>Paste a list…</button>
                    <button className="quiet danger" onClick={confirmRemove}><Trash/>Remove the deck</button>
                </div>
            </div>

            <DeckSearch board={board} onBoard={setBoard} view={view} onView={setView} focus={cards.length === 0 && !pasteOnOpen} onAdd={add} onHover={hover} onLeave={() => setHovered(undefined)}/>
            <div className="deck-editor">
                <div className="deck-main">
                    {cards.length === 0 && <p className="muted">The deck has no cards yet. Search Scryfall above and click a card to add it, or paste a list.</p>}
                    {tokenError && <p className="error" role="alert">{tokenError}</p>}
                    {view === 'text' ? (
                        <div className="deck-columns">
                            {groups.map(group => (
                                <section key={group.key} className="deck-group" aria-label={group.title}>
                                    <h3>{group.title} <span className="meta">{copies(group.cards)}</span></h3>
                                    <ul>
                                        {group.cards.map(card => (
                                            <li key={card.id} className="deck-card" style={{ anchorName: `--card-${card.id}` }}
                                                onMouseEnter={hover(card.printing)} onMouseLeave={() => setHovered(undefined)}>
                                                <input className="deck-qty" type="number" min={1} max={99} aria-label={`Copies of ${card.printing.name}`} value={card.quantity}
                                                       onChange={e => setQuantity(card.id, Number(e.target.value))}/>
                                                <button className="deck-card-name" popoverTarget={`menu-${card.id}`}>{card.printing.name}</button>
                                                {warning(issuesOf(card), 'warning')}
                                                <ManaCost cost={card.facts.manaCost}/>
                                                <button className="quiet deck-card-more" popoverTarget={`menu-${card.id}`} aria-label={`More for ${card.printing.name}`}><Ellipsis/></button>
                                                {menu(card)}
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            ))}
                        </div>
                    ) : (
                        <div className="deck-stacks">
                            {groups.map(group => (
                                <section key={group.key} className="deck-group deck-stack" aria-label={group.title}>
                                    <h3>{group.title} <span className="meta">{copies(group.cards)}</span></h3>
                                    <div className="stack-cards">
                                        {group.cards.map(card => (
                                            <div key={card.id} className="stack-card" style={{ anchorName: `--card-${card.id}` }}>
                                                <button className="stack-image" popoverTarget={`menu-${card.id}`} aria-label={`${card.quantity} ${card.printing.name}`}>
                                                    <img src={faceImageUris(card.printing, 'front')?.normal} alt="" loading="lazy"/>
                                                </button>
                                                {card.quantity > 1 && <span className="stack-quantity">×{card.quantity}</span>}
                                                {warning(issuesOf(card), 'stack-warning')}
                                                {menu(card)}
                                            </div>
                                        ))}
                                    </div>
                                </section>
                            ))}
                        </div>
                    )}
                </div>

                <aside className="deck-side">
                    <section>
                        <h3><ChartColumn/>Mana curve</h3>
                        <div className="curve" aria-label="Mana curve">
                            {stats.curve.map((amount, value) => (
                                <div key={value} className="curve-bar" style={{ '--share': amount / highest } as CSSProperties} title={`${count(amount, 'card')} of mana value ${value === 7 ? '7 or more' : value}`}>
                                    <span>{amount || ''}</span>
                                    <i/>
                                    <span className="meta">{value === 7 ? '7+' : value}</span>
                                </div>
                            ))}
                        </div>
                    </section>
                    <section>
                        <h3><Palette/>Colours</h3>
                        <ul className="color-counts">
                            {COLORS.filter(color => stats.colors[color] > 0).map(color => (
                                <li key={color}><span className="mana" data-color={color}>{color}</span>{COLOR_NAMES[color]} <span className="meta">{stats.colors[color]}</span></li>
                            ))}
                        </ul>
                    </section>
                    <section>
                        <h3>{problems.length > 0 ? <TriangleAlert/> : <CircleCheck/>}{deck.format ? formatName(deck.format) : 'Format'}</h3>
                        {!deck.format
                            ? <p className="meta">Pick a format above to check the deck against it.</p>
                            : problems.length === 0
                                ? <p className="meta">The deck is legal in {formatName(deck.format)}.</p>
                                : <ul className="deck-problems">{problems.map(problem => <li key={problem.message} className="warning">{problem.message}</li>)}</ul>}
                    </section>
                </aside>
            </div>

            {hovered && <HoverCard {...hovered}/>}
            {changingCard && <PrintingDialog card={changingCard} onUse={printing => setCards(all => changePrinting(all, changingCard.id, printing, changingCard.quantity).cards)}
                                             onClose={() => setChanging(undefined)}/>}
            {pasting && <PasteList title={`Paste a list into ${deck.name ?? 'the deck'}`} onAdd={addList} onClose={() => setPasting(false)}/>}
        </section>
    );
}

// The actions on a card of the deck, under the card that opened them.
function CardMenu({ card, onPrinting, onMove, onRemove }: { card: DeckCard, onPrinting(): void, onMove(board: DeckBoard): void, onRemove(): void }) {
    const menu = useRef<HTMLDivElement>(null);
    const act = (action: () => void) => () => {
        menu.current?.hidePopover();
        action();
    };

    return (
        <div ref={menu} id={`menu-${card.id}`} popover="auto" className="deck-card-menu" style={{ positionAnchor: `--card-${card.id}` }}>
            <span className="meta">{card.printing.name}, {card.printing.set.toUpperCase()} #{card.printing.collector_number}</span>
            <button className="quiet" onClick={act(onPrinting)}>Change the printing…</button>
            {DECK_BOARDS.filter(([board]) => board !== card.board).map(([board, label]) => (
                <button key={board} className="quiet" onClick={act(() => onMove(board))}>Move to {label}</button>
            ))}
            <button className="quiet danger" onClick={act(onRemove)}><Trash/>Remove from the deck</button>
        </div>
    );
}

// Next to the card it belongs to, on the side with more room.
function HoverCard({ printing, rect }: Hovered) {
    const image = faceImageUris(printing, 'front')?.normal;
    if (!image) return null;
    const width = 250;
    const height = width * 88 / 63;
    const left = rect.right + 12 + width < window.innerWidth ? rect.right + 12 : Math.max(8, rect.left - 12 - width);
    const top = Math.min(Math.max(8, rect.top + rect.height / 2 - height / 2), window.innerHeight - height - 8);
    return <img className="deck-hover" src={image} alt="" style={{ left, top, width }}/>;
}

interface SearchProps {
    board: DeckBoard;
    onBoard(board: DeckBoard): void;
    view: View;
    onView(view: View): void;
    focus: boolean;
    onAdd(card: FoundCard): void;
    onHover(printing: ScryfallCard): (event: MouseEvent<HTMLElement>) => void;
    onLeave(): void;
}

// Searches only when asked, since every search is a request to Scryfall. The results stay open for adding several cards.
function DeckSearch({ board, onBoard, view, onView, focus, onAdd, onHover, onLeave }: SearchProps) {
    const [query, setQuery] = useState('');
    const [result, setResult] = useState<{ query: string, page: number, cards: FoundCard[], total: number, more: boolean }>();
    const [searching, setSearching] = useState(false);
    const [error, setError] = useState<string>();
    const area = useRef<HTMLDivElement>(null);

    // A click elsewhere or Escape closes the results, as they close a menu.
    useEffect(() => {
        if (!result && !error) return;
        function outside(event: PointerEvent) {
            if (!area.current?.contains(event.target as Node)) close();
        }
        function escape(event: KeyboardEvent) {
            if (event.key === 'Escape' && !document.querySelector('dialog[open]')) close();
        }
        document.addEventListener('pointerdown', outside);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('keydown', escape);
        };
    }, [result, error]);

    async function search(searched: string, page: number) {
        setSearching(true);
        setError(undefined);
        try {
            const found = await api.searchDeckCards(searched, page);
            setResult(current => ({ query: searched, page, ...found, cards: page === 1 ? found.cards : [...current?.cards ?? [], ...found.cards] }));
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setSearching(false);
        }
    }

    function submit(event: FormEvent) {
        event.preventDefault();
        void search(query.trim(), 1);
    }

    function close() {
        setResult(undefined);
        setError(undefined);
        onLeave();
    }

    return (
        <div className="deck-toolbar" ref={area} data-guide="deck">
            <form className="deck-search" onSubmit={submit}>
                <label className="search grow">
                    <Search/>
                    <input type="search" autoFocus={focus} aria-label="Add a card" placeholder="Add a card: its name, or a Scryfall search like t:goblin cmc<=2" value={query}
                           onChange={e => setQuery(e.target.value)}/>
                </label>
                <label className="deck-target">
                    <span className="muted">to</span>
                    <select aria-label="Board to add to" value={board} onChange={e => onBoard(e.target.value as DeckBoard)}>
                        {DECK_BOARDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                </label>
                <button className="primary" disabled={searching || query.trim() === ''}><Search/>Search</button>
            </form>
            <div className="segmented" role="group" aria-label="View">
                <button aria-pressed={view === 'text'} onClick={() => onView('text')}><List/>Text</button>
                <button aria-pressed={view === 'stacks'} onClick={() => onView('stacks')}><LayoutGrid/>Stacks</button>
            </div>

            {(searching || error || result) && (
                <div className="deck-results" role="region" aria-label="Search results">
                    {searching && <ProgressBar progress={undefined} label="Searching Scryfall"/>}
                    {error && <p className="error" role="alert">{error}</p>}
                    {result && (
                        <>
                            <div className="row">
                                <span className="status grow">
                                    {result.total === 0 ? `Scryfall has no card for "${result.query}".`
                                        : `${count(result.total, 'card')} found. A click adds a copy to the ${DECK_BOARDS.find(([value]) => value === board)![1]}.`}
                                </span>
                                <button className="quiet" onClick={close}><X/>Close</button>
                            </div>
                            <ul className="deck-result-list">
                                {result.cards.map(card => (
                                    <li key={card.printing.id}>
                                        <button className="deck-result" aria-label={`Add ${card.printing.name}`} onClick={() => onAdd(card)}
                                                onMouseEnter={onHover(card.printing)} onMouseLeave={onLeave}>
                                            <img src={faceImageUris(card.printing, 'front')?.art_crop} alt="" loading="lazy"/>
                                            <span className="deck-result-text">
                                                <span className="name">{card.printing.name}</span>
                                                <span className="meta">{card.printing.type_line}</span>
                                            </span>
                                            <ManaCost cost={card.facts.manaCost}/>
                                            <Plus/>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                            {result.more && <button disabled={searching} onClick={() => void search(result.query, result.page + 1)}><Plus/>Show more</button>}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

// Each symbol of a cost like {2}{U}{U}; the halves of a split card are kept apart.
function ManaCost({ cost }: { cost: string }) {
    return (
        <span className="mana-cost" aria-label={cost}>
            {cost.split(' // ').map((half, index) => (
                <span key={index} className="mana-cost">
                    {index > 0 && <span className="meta">//</span>}
                    {(half.match(/\{[^}]+\}/g) ?? []).map((symbol, position) => {
                        const value = symbol.slice(1, -1);
                        return <span key={position} className="mana" data-color={/^[WUBRGC]$/.test(value) ? value : undefined}>{value}</span>;
                    })}
                </span>
            ))}
        </span>
    );
}

function PrintingDialog({ card, onUse, onClose }: { card: DeckCard, onUse(printing: ScryfallCard): void, onClose(): void }) {
    const dialog = useRef<HTMLDialogElement>(null);

    useEffect(() => dialog.current?.showModal(), []);

    function use(printing: ScryfallCard) {
        onUse(printing);
        dialog.current?.close();
    }

    return (
        <dialog ref={dialog} className="card-editor printing-dialog" aria-labelledby="printing-title" onClose={onClose}>
            <header className="dialog-header">
                <div>
                    <h2 id="printing-title">Printing of {card.printing.name}</h2>
                    <span className="meta">Click a printing to use it. MPC Autofill images picked for the old printing are dropped.</span>
                </div>
                <button className="quiet" onClick={() => dialog.current?.close()}><X/>Close</button>
            </header>
            <div className="candidates">
                <PrintingCandidates card={{ name: card.printing.name, printing: card.printing }} face="front" selected={card.printing.id} nonfoilOnly={false} onSelect={use} onUse={use}/>
            </div>
        </dialog>
    );
}

// The cards of the list are looked up on Scryfall and added; the notes on lines that were no card stay on screen until closed.
function PasteList({ title, onAdd, onClose }: { title: string, onAdd(entries: DeckEntry[]): void, onClose(): void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [notes, setNotes] = useState<string[]>();
    const running = useTasks().find(task => task.kind !== 'browser');
    const progress = useProgress(busy);

    useEffect(() => dialog.current?.showModal(), []);

    async function add(event: FormEvent) {
        event.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
            const { entries, notes } = await api.resolveDeckList(text);
            onAdd(entries);
            if (notes.length === 0) {
                dialog.current?.close();
                return;
            }
            setNotes([`Added ${count(entries.reduce((total, entry) => total + entry.quantity, 0), 'card')}.`, ...notes]);
            setText('');
        } catch (e) {
            if (!wasStopped(e)) setError(errorMessage(e));
        } finally {
            setBusy(false);
        }
    }

    return (
        <dialog ref={dialog} className="review-dialog" aria-labelledby="paste-title" onClose={onClose}>
            <header className="dialog-header">
                <div>
                    <h2 id="paste-title">{title}</h2>
                    <span className="meta">
                        Paste a list as Moxfield, Archidekt, Arena or MTGO export it. Headings like Commander or Sideboard put the cards on that board;
                        a set code and number in brackets pick the printing.
                    </span>
                </div>
                <button className="quiet" onClick={() => dialog.current?.close()}><X/>Close</button>
            </header>
            <form className="form" onSubmit={e => void add(e)}>
                <textarea className="deck-list" aria-label="Deck list" rows={12} placeholder={LIST_EXAMPLE} spellCheck={false} value={text} onChange={e => setText(e.target.value)}/>
                <div className="row">
                    <button type="submit" className="primary" disabled={busy || running !== undefined || text.trim() === ''}><Plus/>Add the cards</button>
                    {busy && running && <button type="button" className="quiet" onClick={() => void api.stopTask(running.id)}><CircleStop/>Cancel</button>}
                    {!busy && running && <span className="status">{running.title} is still running.</span>}
                </div>
                {busy && <ProgressBar progress={progress} label="Looking up the cards on Scryfall"/>}
                {error && <p className="error" role="alert">{error}</p>}
                {notes?.map(note => <span key={note} className={note.startsWith('Added') ? 'status' : 'warning'}>{note}</span>)}
            </form>
        </dialog>
    );
}
