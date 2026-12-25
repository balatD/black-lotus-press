import { type CSSProperties, type DragEvent, type RefObject, useState } from "react";
import { ArrowLeft, CircleStop, GripVertical, ImagePlus, Images, LayoutGrid, List, ListPlus, Plus, Search, ZoomIn, ZoomOut } from "lucide-react";
import { combineAdjustments, DEFAULT_HOME_PRINT, type Order, type OrderCard, type ScryfallCard } from "../../../../src/model.js";
import { buildPacks, CARDS_PER_PACK, faceImageUris, fillFreeSlots, fillingTokens, mpcfillImage, packPrice, shopDeck } from "../../../../src/pipeline/packs.js";
import { PAPERS } from "../../../../src/output/sheetLayout.js";
import { printedValue } from "../../../../src/printings.js";
import { api, errorMessage, wasStopped } from "../api.js";
import { boardName, count, describePrinting, formatEuro } from "../format.js";
import { CardEditor } from "../components/CardEditor.js";
import { lacksMpcfill, MpcfillReview } from "../components/MpcfillReview.js";
import { RegistrationMark } from "../components/Decor.js";
import { ScryfallPicker } from "../components/ScryfallPicker.js";
import { useStoredState } from "../useStoredState.js";
import { adjustmentFilter } from "../adjust.js";
import { tcgPreview } from "../shops.js";
import { ProgressBar } from "../components/ProgressBar.js";
import { useTasks } from "../useTasks.js";
import { useProgress } from "../useProgress.js";

interface Props {
    order: Order;
    update(change: (order: Order) => Order): void;
    // The name search, which Cmd/Ctrl+F focuses.
    search?: RefObject<HTMLInputElement | null>;
    onSetup?(): void;
}

type View = 'list' | 'cards';

const isLowRes = (card: OrderCard) => !card.customImage && !card.mpcfill?.front && card.printing?.image_status === 'lowres';
export const isNotOnScryfall = (card: OrderCard) => !card.printing && !card.customImage && !card.tcgCard;

// The kinds of cards the tab can show alone, as the badges name them.
const KINDS: [label: string, matches: (card: OrderCard) => boolean][] = [
    ['Low-res', isLowRes],
    ['Not on Scryfall', isNotOnScryfall],
    ['MPC Autofill', card => card.mpcfill !== undefined],
    ['Tokens', card => card.isToken],
    ['Switched off', card => card.excluded]
];

const ZOOM_MIN = 110;
const ZOOM_MAX = 420;
const ZOOM_STEP = 30;

export function CardsTab({ order, update, search, onSetup }: Props) {
    const [filter, setFilter] = useState('');
    const [kind, setKind] = useState<string>();
    // The cards Previous and Next step through stay those shown when the editor opened, even when an edit takes a card out of the filter.
    const [editing, setEditing] = useState<{ id: string, ids: string[] }>();
    const [dragged, setDragged] = useState<number>();
    const [target, setTarget] = useState<number>();
    const [view, setView] = useStoredState<View>('cards-view', 'list');
    const [zoom, setZoom] = useStoredState('cards-zoom', 180);
    const [adding, setAdding] = useState(false);
    const [imageError, setImageError] = useState<string>();
    const addButton = order.tcg === 'magic' ? <button onClick={() => setAdding(true)}><Plus/>Add a card…</button>
        : order.tcg === 'other' && <button className={order.cards.length === 0 ? 'primary' : ''} data-guide="deck" onClick={() => void addImages()}><ImagePlus/>Add images…</button>;
    const picker = adding && <ScryfallPicker kind="card" onPick={addCard} onClose={() => setAdding(false)}/>;

    // A card added here belongs to no deck, so updating the decks keeps it. It opens in the editor, where its printing and image are chosen.
    function addCard(printing: ScryfallCard) {
        // Closed right away: the empty tab gives way to the cards, which would show the picker again.
        setAdding(false);
        const existing = order.cards.find(card => card.deck === '' && !card.isToken && card.printing?.id === printing.id && !card.customImage && !card.mpcfill);
        const id = existing?.id ?? crypto.randomUUID();
        update(current => ({
            ...current,
            cards: existing
                ? current.cards.map(card => card.id === id ? { ...card, quantity: card.quantity + 1 } : card)
                : [...current.cards, { id, deck: '', board: 'mainboard', name: printing.name, quantity: 1, isToken: false, excluded: false, printing }]
        }));
        setEditing({ id, ids: [id] });
    }

    // Other cards are their own images, one card each, named after the files.
    async function addImages() {
        setImageError(undefined);
        try {
            const images = await api.pickCardImages();
            update(current => ({
                ...current,
                cards: [...current.cards, ...images.map(image => ({
                    id: crypto.randomUUID(), deck: '', board: 'mainboard', name: image.name, quantity: 1, isToken: false, excluded: false, customImage: { front: image.file }
                }))]
            }));
        } catch (e) {
            setImageError(errorMessage(e));
        }
    }

    if (order.cards.length === 0 && order.tcg === 'other') {
        return (
            <div className="empty">
                <RegistrationMark size={56} className="empty-mark"/>
                <h2>No cards yet</h2>
                <p>Add the images of your cards, one card each. Their size is set on the Setup tab.</p>
                <div className="row">{addButton}</div>
                {imageError && <p className="status error">{imageError}</p>}
            </div>
        );
    }

    if (order.cards.length === 0) {
        return (
            <div className="empty">
                <RegistrationMark size={56} className="empty-mark"/>
                <h2>No cards yet</h2>
                <p>Import the decks on the Setup tab to see their cards here{order.tcg === 'magic' ? ', or add cards one by one from Scryfall' : ''}.</p>
                <div className="row">
                    <button className="primary" data-guide="setup" onClick={onSetup}><ArrowLeft/>Go to Setup</button>
                    {addButton}
                </div>
                {picker}
            </div>
        );
    }

    const deckNames = new Map(order.decks.map(deck => [deck.url, deck.name ?? deck.url]));
    const searching = filter.trim() !== '';
    const filtering = searching || kind !== undefined;
    const matchesKind = KINDS.find(([label]) => label === kind)?.[1];
    const visible = order.cards
        .map((card, index) => ({ card, index }))
        .filter(({ card }) => (!searching || card.name.toLowerCase().includes(filter.trim().toLowerCase())) && (!matchesKind || matchesKind(card)));
    const kinds = KINDS.map(([label, matches]) => ({ label, amount: order.cards.filter(matches).length })).filter(({ label, amount }) => amount > 0 || label === kind);
    const edit = (id: string) => setEditing({ id, ids: visible.map(({ card }) => card.id) });

    function changeCard(id: string, change: (card: OrderCard) => OrderCard) {
        update(current => ({ ...current, cards: current.cards.map(card => card.id === id ? change(card) : card) }));
    }

    function move(from: number, to: number) {
        if (to < 0 || to >= order.cards.length || from === to) return;
        update(current => {
            const cards = [...current.cards];
            const [card] = cards.splice(from, 1);
            cards.splice(to, 0, card!);
            return { ...current, cards };
        });
    }

    function dragProps(index: number) {
        return {
            draggable: !filtering,
            onDragStart: () => setDragged(index),
            onDragOver: (event: DragEvent) => {
                event.preventDefault();
                setTarget(index);
            },
            onDragEnd: () => {
                setDragged(undefined);
                setTarget(undefined);
            },
            onDrop: (event: DragEvent) => {
                event.preventDefault();
                if (dragged !== undefined) move(dragged, index);
                setDragged(undefined);
                setTarget(undefined);
            }
        };
    }

    const filterFor = (card: OrderCard) => adjustmentFilter(combineAdjustments(order.adjustments, card.adjustments));
    const setQuantity = (card: OrderCard, quantity: number) => changeCard(card.id, c => ({ ...c, quantity: Math.max(1, quantity || 1) }));
    const setPrinted = (card: OrderCard, printed: boolean) => changeCard(card.id, c => ({ ...c, excluded: !printed }));

    return (
        <div className="cards">
            <Summary order={order} update={update}/>

            <div className="toolbar">
                <label className="search grow">
                    <Search/>
                    <input ref={search} type="search" placeholder="Find a card by name" value={filter} onChange={e => setFilter(e.target.value)}/>
                </label>
                <div className="segmented" role="group" aria-label="View">
                    <button aria-pressed={view === 'list'} onClick={() => setView('list')}><List/>List</button>
                    <button aria-pressed={view === 'cards'} onClick={() => setView('cards')}><LayoutGrid/>Cards</button>
                </div>
                {addButton}
                {imageError && <span className="status error">{imageError}</span>}
                {view === 'cards' && (
                    <div className="zoom">
                        <button className="quiet" aria-label="Smaller cards" disabled={zoom <= ZOOM_MIN} onClick={() => setZoom(Math.max(ZOOM_MIN, zoom - ZOOM_STEP))}><ZoomOut/></button>
                        <input type="range" aria-label="Card size" min={ZOOM_MIN} max={ZOOM_MAX} step={10} value={zoom} onChange={e => setZoom(Number(e.target.value))}/>
                        <button className="quiet" aria-label="Bigger cards" disabled={zoom >= ZOOM_MAX} onClick={() => setZoom(Math.min(ZOOM_MAX, zoom + ZOOM_STEP))}><ZoomIn/></button>
                    </div>
                )}
            </div>
            <div className="row">
            {kinds.length > 0 && (
                <div className="chips" role="group" aria-label="Show">
                    <button className="chip" aria-pressed={kind === undefined} onClick={() => setKind(undefined)}>All ({order.cards.length})</button>
                    {kinds.map(({ label, amount }) => (
                        <button key={label} className="chip" aria-pressed={kind === label} onClick={() => setKind(kind === label ? undefined : label)}>{label} ({amount})</button>
                    ))}
                </div>
            )}
            {order.tcg === 'magic' && <SharpestImages order={order} update={update}/>}
            </div>
            {(filtering || view === 'cards') && <p className="status">{filtering ? 'Clear the search and show all cards to reorder them.'
                : 'Drag cards to change the print order, click a card to choose its image, copies and brightness.'}</p>}

            {view === 'list' ? (
                <ol className="card-list">
                    {visible.map(({ card, index }) => (
                        <li key={card.id} className={`card-row${card.excluded ? ' excluded' : ''}${target === index ? ' drop-target' : ''}`} {...dragProps(index)}>
                            <div className="card-line">
                                <button className="handle" aria-label={`Move ${card.name}`} title="Drag, or press Alt + arrow keys, to change the print order" disabled={filtering}
                                        onKeyDown={event => {
                                            if (!event.altKey) return;
                                            if (event.key === 'ArrowUp') move(index, index - 1);
                                            if (event.key === 'ArrowDown') move(index, index + 1);
                                        }}><GripVertical/></button>
                                <Thumbnail card={card} filter={filterFor(card)}/>
                                <button className="card-name" aria-haspopup="dialog" onClick={() => edit(card.id)}>
                                    <span className="name">{card.name}</span>
                                    <span className="meta">{describePrinting(card)}</span>
                                </button>
                                <span className="meta deck-board">{deckNames.get(card.deck) ?? 'Added here'}<br/>{boardName(card.board)}</span>
                                <Badges card={card}/>
                                <input className="quantity" type="number" min={1} max={99} value={card.quantity} aria-label={`Copies of ${card.name}`}
                                       onChange={e => setQuantity(card, Number(e.target.value))}/>
                                <label className="print-toggle">
                                    <input type="checkbox" checked={!card.excluded} onChange={e => setPrinted(card, e.target.checked)}/>
                                    <span>Print</span>
                                </label>
                            </div>
                        </li>
                    ))}
                </ol>
            ) : (
                <ol className="card-grid" style={{ '--card-width': `${zoom}px` } as CSSProperties}>
                    {visible.map(({ card, index }) => (
                        <li key={card.id} className={`card-tile${card.excluded ? ' excluded' : ''}${target === index ? ' drop-target' : ''}`} {...dragProps(index)}>
                            <button className="tile-image" aria-label={`${card.name}, ${describePrinting(card)}`} onClick={() => edit(card.id)}>
                                <CardImage card={card} large={zoom > 240} filter={filterFor(card)}/>
                                {card.quantity > 1 && <span className="tile-quantity">×{card.quantity}</span>}
                                {card.excluded && <span className="tile-off">Not printed</span>}
                            </button>
                            <span className="tile-name">{card.name}</span>
                            <Badges card={card}/>
                        </li>
                    ))}
                </ol>
            )}

            {editing && <CardEditor order={order} update={update} ids={editing.ids} start={editing.id} onClose={() => setEditing(undefined)}/>}
            {picker}
        </div>
    );
}

// The image a face is printed from, in the same order as the processing: own image, Yu-Gi-Oh or Pokémon card, MPC Autofill image, Scryfall scan.
function faceImage(card: OrderCard, face: 'front' | 'back', size: 'small' | 'normal' | 'large') {
    const own = face === 'front' ? card.customImage?.front : card.customImage?.back;
    if (own) return `preview://image/${encodeURIComponent(own)}`;
    if (card.tcgCard) return face === 'front' ? tcgPreview(card.tcgCard, size === 'small') : undefined;
    const mpcfill = card.mpcfill?.[face];
    if (mpcfill) return mpcfillImage(mpcfill, size === 'small' ? 'small' : 'large');
    return card.printing && faceImageUris(card.printing, face)?.[size];
}

// For every card without an image of its own, the sharpest MPC Autofill image that shows its printing.
function SharpestImages({ order, update }: Props) {
    const tasks = useTasks();
    const running = tasks.find(task => task.kind !== 'browser');
    const job = running?.kind === 'mpcfill' && running.order === order.name ? running : undefined;
    const progress = useProgress(job !== undefined);
    const [result, setResult] = useState<string>();
    const [error, setError] = useState<string>();
    const [reviewing, setReviewing] = useState(false);
    const missing = order.cards.filter(lacksMpcfill).length;

    async function pick() {
        if (!window.confirm('Use the sharpest MPC Autofill image that shows the printing for every printed card? Cards with an own or MPC Autofill image keep it, '
            + 'cards without a matching image keep their Scryfall scan. Large decks take a few minutes.')) return;
        const open = order.cards.filter(card => !card.excluded && card.printing && !card.customImage && !card.mpcfill).length;
        setResult(undefined);
        setError(undefined);
        try {
            const picks = await api.pickMpcfillImages(order);
            const withPick = (card: OrderCard) => picks[card.id] && !card.customImage && !card.mpcfill ? { ...card, mpcfill: picks[card.id]! } : card;
            update(current => ({ ...current, cards: current.cards.map(withPick) }));
            setResult(`Found MPC Autofill images for ${Object.keys(picks).length} of ${count(open, 'card')}.`);
            // The cards left over are picked by hand, from images of other printings.
            if (order.cards.map(withPick).some(lacksMpcfill)) setReviewing(true);
        } catch (e) {
            if (!wasStopped(e)) setError(errorMessage(e));
        }
    }

    return (
        <div className="sharpest">
            <div className="row">
                <button disabled={running !== undefined} onClick={() => void pick()}><Images/>Use the sharpest MPC Autofill images</button>
                {job && <button className="quiet" onClick={() => void api.stopTask(job.id)}><CircleStop/>Cancel</button>}
                {!job && missing > 0 && <button className="quiet" onClick={() => setReviewing(true)}>Cards without an MPC Autofill image ({missing})</button>}
                {result && <span className="status">{result}</span>}
                {error && <span className="status error">{error}</span>}
            </div>
            {job && <ProgressBar progress={progress} label="Looking for MPC Autofill images"/>}
            {reviewing && <MpcfillReview order={order} update={update} onClose={() => setReviewing(false)}/>}
        </div>
    );
}

function CardImage({ card, large, filter }: { card: OrderCard, large: boolean, filter: string }) {
    const src = faceImage(card, 'front', large ? 'large' : 'normal');
    return src ? <img src={src} alt="" loading="lazy" style={{ filter }}/> : <span className="tile-missing">No image</span>;
}

function Summary({ order, update }: Props) {
    const [findingToken, setFindingToken] = useState(false);
    const { packs, droppedTokens } = buildPacks(order);
    const slots = packs.flat();
    const printed = slots.filter(slot => slot.cardId !== undefined).length;
    const blank = slots.length - printed;
    const excluded = order.cards.filter(card => card.excluded).length;
    const missing = order.cards.filter(card => !card.excluded && isNotOnScryfall(card)).length;
    const lowRes = order.cards.filter(card => !card.excluded && isLowRes(card)).length;
    const value = printedValue(order);
    const price = packs.reduce((total, pack) => total + packPrice(order.shop, pack.length), 0);
    const { shop } = order;
    // The tokens that print, whose copies fill the blank slots first.
    const tokens = fillingTokens(order);
    const homePrint = order.homePrint ?? DEFAULT_HOME_PRINT;

    function addCopy(id: string) {
        update(current => ({ ...current, cards: current.cards.map(card => card.id === id ? { ...card, quantity: card.quantity + 1 } : card) }));
    }

    // A token found on Scryfall belongs to no deck, so updating the decks from Moxfield keeps it.
    function addToken(printing: ScryfallCard) {
        const existing = order.cards.find(card => card.isToken && card.printing?.id === printing.id && !card.customImage && !card.mpcfill);
        if (existing) return addCopy(existing.id);
        const token: OrderCard = { id: crypto.randomUUID(), deck: '', board: 'tokens', name: printing.name, quantity: 1, isToken: true, excluded: false, printing };
        update(current => ({ ...current, cards: [...current.cards, token] }));
    }

    const packing = shop === 'meinspiel'
        ? `${count(packs.length, 'pack')} of ${CARDS_PER_PACK}`
        : shop === 'home' ? `${count(packs.length, 'page')} of ${PAPERS[homePrint.paper].name}${homePrint.copies > 1 ? `, printed ${homePrint.copies} times` : ''}`
        : `${count(packs.length, 'deck')} of up to ${packs.map(pack => shopDeck(shop, pack.length)[0]).join(', ')}`;

    return (
        <div className="summary">
            <p className="headline">
                {count(printed, 'card')} fill {packing}{shop === 'home' ? '.' : <>, about{' '}
                {value > 0 && <><s title="Cardmarket value of the printed cards">{formatEuro(value)}</s>{' '}</>}
                {formatEuro(price)} plus shipping.</>}
            </p>
            {blank > 0 && order.tcg === 'magic' && (
                <div className="free-slots">
                    <p>{count(blank, 'slot')}{packs.length > 1 ? ` of ${shop === 'home' ? 'page' : 'pack'} ${packs.length}` : ''} {blank === 1 ? 'stays' : 'stay'} blank. Fill {blank === 1 ? 'it' : 'them'} with tokens:</p>
                    <div className="row">
                        {tokens.map(token => (
                            <button key={token.id} className="token-copy" aria-label={`Add a copy of ${token.name}`} onClick={() => addCopy(token.id)}>
                                <Thumbnail card={token} filter={adjustmentFilter(combineAdjustments(order.adjustments, token.adjustments))}/>
                                <span>{token.name}<span className="meta"> ×{token.quantity}</span></span>
                                <Plus/>
                            </button>
                        ))}
                        {tokens.length > 0 && <button onClick={() => update(current => ({ ...current, cards: fillFreeSlots(current) }))}><ListPlus/>Fill all blank slots</button>}
                        <button className="quiet" onClick={() => setFindingToken(true)}><Search/>Find a token…</button>
                    </div>
                </div>
            )}
            {findingToken && <ScryfallPicker kind="token" onPick={addToken} onClose={() => setFindingToken(false)}/>}
            {droppedTokens.length > 0 && (
                <p>Left out because they would need {order.shop === 'meinspiel' ? 'another pack' : 'a larger deck'}: {droppedTokens.map(token => token.copies > 1 ? `${token.card.name} ×${token.copies}` : token.card.name).join(', ')}.</p>
            )}
            {excluded > 0 && <p className="muted">{count(excluded, 'card is', 'cards are')} switched off.</p>}
            {missing > 0 && <p className="error">{count(missing, 'card was', 'cards were')} not found on Scryfall and will not be printed. Pick another printing or an own image.</p>}
            {lowRes > 0 && <p className="warning">{count(lowRes, 'card only has a', 'cards only have')} low-resolution scan{lowRes === 1 ? '' : 's'} and may print blurry.</p>}
        </div>
    );
}

function Thumbnail({ card, filter }: { card: OrderCard, filter: string }) {
    const src = faceImage(card, 'front', 'small');
    return src ? <img className="thumb" src={src} alt="" loading="lazy" style={{ filter }}/> : <span className="thumb missing"/>;
}

function Badges({ card }: { card: OrderCard }) {
    const badges: [string, string][] = [];
    if (card.printing && faceImageUris(card.printing, 'back')) badges.push(['Double-faced', '']);
    if (card.isToken) badges.push(['Token', '']);
    if (card.customImage) badges.push(['Own image', 'own']);
    if (card.mpcfill) badges.push(['MPC Autofill', 'own']);
    if (isLowRes(card)) badges.push(['Low-res', 'warning']);
    if (isNotOnScryfall(card)) badges.push(['Not on Scryfall', 'error']);

    return <span className="badges">{badges.map(([label, kind]) => <span key={label} className={`badge ${kind}`}>{label}</span>)}</span>;
}
