import { type FormEvent, useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { DefaultOrder, MAGIC_LANGUAGES, type Order, POKEMON_LANGUAGES, type ProcessingProfile, type Shop, type Tcg, TCG_NAMES } from "../../../../src/model.js";
import { errorMessage } from "../api.js";
import { describeCopyright, describeProcessing } from "../format.js";
import { SHOPS } from "../shops.js";
import { useStoredState } from "../useStoredState.js";
import { CardSizeSection } from "../screens/SetupTab.js";
import { orderNameProblem } from "./Rail.js";

interface Props {
    shop: Shop;
    // The orders of every shop, which the name must not take.
    orders: Order[];
    profiles: ProcessingProfile[];
    // Pasting is true when the order's deck is to be built from a pasted list.
    onCreate(order: Order, pasting: boolean): Promise<void>;
    onClose(): void;
}

type DeckSource = 'build' | 'paste' | 'link';

const DECK_SOURCES: [DeckSource, string][] = [['build', 'Build it here'], ['paste', 'Paste a list'], ['link', 'Moxfield or Archidekt link']];

const GAMES: Record<Tcg, string> = {
    magic: 'Decks built here or from Moxfield and Archidekt, with the cards from Scryfall',
    yugioh: 'Deck lists of EDOPro, Dueling Nexus and YGOPRODeck',
    pokemon: 'Deck lists of Pokémon TCG Live and Limitless',
    lorcana: 'Deck lists of Dreamborn and Inkdecks',
    onepiece: 'Deck lists of OPTCGSim and Limitless',
    sorcery: 'Deck links of sorcerytcg.com, formerly Curiosa',
    other: 'Your own images, in a card size of their own'
};

// The order is made up here and only saved on Create order, so cancelling leaves nothing behind.
export function NewOrder({ shop, orders, profiles, onCreate, onClose }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const nameInput = useRef<HTMLInputElement>(null);
    const [name, setName] = useState('');
    const [draft, setDraft] = useState<Order>({ ...DefaultOrder, shop, profile: profiles[0] ?? DefaultOrder.profile });
    // Where the last new order's deck came from.
    const [source, setSource] = useStoredState<DeckSource>('new-order-deck', 'build');
    const built = draft.tcg === 'magic' && source !== 'link';
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const problem = orderNameProblem(name, orders, shop);

    useEffect(() => {
        dialog.current?.showModal();
        nameInput.current?.focus();
    }, []);

    function chooseGame(tcg: Tcg) {
        const { language: _, cardSize: __, homePrint: ___, ...rest } = draft;
        setDraft({ ...rest, tcg });
    }

    function setLanguage(language: string) {
        const { language: _, ...rest } = draft;
        setDraft(language ? { ...rest, language } : rest);
    }

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (problem) return;
        setBusy(true);
        setError(undefined);
        try {
            // A deck built here has its cards in the order, so it has no boards to import.
            await onCreate(built ? { ...draft, name, decks: [{ url: `built:${crypto.randomUUID()}`, data: [], name }] } : { ...draft, name }, built && source === 'paste');
            dialog.current?.close();
        } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
        }
    }

    return (
        <dialog ref={dialog} className="review-dialog new-order-dialog" aria-labelledby="new-order-title" onClose={onClose}>
            <header className="dialog-header">
                <div>
                    <h2 id="new-order-title">New order</h2>
                    <span className="meta">For {SHOPS[shop].name}. The decks go in next, on the Setup tab of the order.</span>
                </div>
                <button className="quiet" onClick={() => dialog.current?.close()}><X/>Close</button>
            </header>

            <form className="form" onSubmit={submit}>
                <div className="field" data-guide="name">
                    <label htmlFor="new-order-name">Name</label>
                    <input id="new-order-name" ref={nameInput} placeholder="Order name" value={name} aria-invalid={name !== '' && !!problem} onChange={e => setName(e.target.value)}/>
                    {name !== '' && problem && <p className="hint error">{problem}</p>}
                </div>

                {/* Only the home printer prints other games than Magic. */}
                {shop === 'home' && (
                    <div className="game-choices" role="group" aria-label="Card game">
                        {(Object.keys(TCG_NAMES) as Tcg[]).map(game => (
                            <button key={game} type="button" className="game-choice" aria-pressed={game === draft.tcg} onClick={() => chooseGame(game)}>
                                <strong>{TCG_NAMES[game]}</strong>
                                <span className="meta">{GAMES[game]}</span>
                            </button>
                        ))}
                    </div>
                )}

                {draft.tcg === 'magic' && (
                    <div className="field" data-guide="name">
                        <span className="muted">Deck</span>
                        <div className="segmented" role="group" aria-label="Deck">
                            {DECK_SOURCES.map(([value, label]) => <button key={value} type="button" aria-pressed={value === source} onClick={() => setSource(value)}>{label}</button>)}
                        </div>
                        <p className="hint">
                            {source === 'build' ? 'Search Scryfall for the cards on the Setup tab of the order, as on Moxfield.'
                                : source === 'paste' ? 'Paste a list as Moxfield, Archidekt, Arena or MTGO export it; the deck is then built from it, to change as you like.'
                                    : 'Paste the link on the Setup tab of the order; Update brings the deck\'s later changes.'}
                        </p>
                    </div>
                )}
                {draft.tcg === 'magic' && !built && (
                    <div className="field">
                        <label htmlFor="new-order-language">Card language</label>
                        <select id="new-order-language" value={draft.language ?? ''} onChange={e => setLanguage(e.target.value)}>
                            <option value="">As the decks have them</option>
                            {MAGIC_LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                        </select>
                        <p className="hint">The decks import in the printings of this language where Scryfall has them.</p>
                    </div>
                )}
                {draft.tcg === 'pokemon' && (
                    <div className="field">
                        <label htmlFor="new-order-language">Card language</label>
                        <select id="new-order-language" value={draft.language ?? 'en'} onChange={e => setLanguage(e.target.value)}>
                            {POKEMON_LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                        </select>
                        <p className="hint">The language of the card images; cards without an image in it print in English.</p>
                    </div>
                )}
                {draft.tcg === 'other' && <CardSizeSection order={draft} onChange={setDraft}/>}

                {profiles.length > 0 && (
                    <div className="field">
                        <label htmlFor="new-order-profile">Processing profile</label>
                        <select id="new-order-profile" value={draft.profile.name} onChange={e => setDraft({ ...draft, profile: profiles.find(profile => profile.name === e.target.value)! })}>
                            {profiles.map(profile => <option key={profile.name} value={profile.name}>{profile.name}</option>)}
                        </select>
                        <p className="hint">{describeProcessing(draft.profile)}, {describeCopyright(draft.profile.postProcessing)}.</p>
                    </div>
                )}

                {error && <p className="error" role="alert">{error}</p>}
                <div className="row">
                    <button type="submit" className="primary" disabled={busy || !!problem}><Plus/>Create order</button>
                    <button type="button" className="quiet" onClick={() => dialog.current?.close()}><X/>Cancel</button>
                </div>
            </form>
        </dialog>
    );
}
