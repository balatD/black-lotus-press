import { useState } from "react";
import { LifeBuoy, Package, PackageOpen, Plus, Search, SlidersHorizontal, Store } from "lucide-react";
import { isBuiltDeckUrl, isValidOrderName, type Order, type Shop, TCG_NAMES } from "../../../../src/model.js";
import { buildPacks } from "../../../../src/pipeline/packs.js";
import { ColorBar, RegistrationMark } from "./Decor.js";
import { Tasks } from "./Tasks.js";
import { UpdateNotice } from "./UpdateNotice.js";
import { useShortcut } from "../useShortcut.js";
import { SHOPS } from "../shops.js";

interface Props {
    // The orders of every shop; the list shows those of the chosen shop.
    orders: Order[];
    shop: Shop | undefined;
    onSwitchShop(): void;
    onNewOrder(): void;
    guide: boolean;
    onShowGuide(): void;
    guideSlot(slot: HTMLDivElement | null): void;
    selected: string | undefined;
    profilesSelected: boolean;
    onSelectOrder(name: string): void;
    onSelectProfiles(): void;
    onImportOrder(): void;
}

export function Rail({ orders, shop, onSwitchShop, onNewOrder, guide, onShowGuide, guideSlot, selected, profilesSelected, onSelectOrder, onSelectProfiles, onImportOrder }: Props) {
    const [query, setQuery] = useState('');
    // Orders belong to a shop, so there is none to create before one is chosen.
    useShortcut('n', () => shop && onNewOrder());

    return (
        <nav className="rail">
            <div className="brand">
                <RegistrationMark size={26}/>
                <div>
                    Black Lotus Press
                    <small>Print files for {shop && SHOPS[shop].name}</small>
                </div>
            </div>
            <ColorBar/>

            <div>
                <h2>Orders</h2>
                <label className="search rail-search">
                    <Search/>
                    <input type="search" placeholder="Find an order" value={query} onChange={e => setQuery(e.target.value)}/>
                </label>
                <ul className="rail-list">
                    {orders.filter(order => order.shop === shop && order.name.toLowerCase().includes(query.trim().toLowerCase())).map(order => (
                        <li key={order.name}>
                            <button className="rail-item" aria-current={order.name === selected ? 'page' : undefined} onClick={() => onSelectOrder(order.name)}>
                                <span className="with-icon"><Package/>{order.name}</span>
                                <span className="meta">{describe(order)}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            </div>

            <div className="row">
                <button className="quiet" data-guide="create" onClick={onNewOrder}><Plus/>New order</button>
                <button className="quiet" onClick={onImportOrder}><PackageOpen/>Import order</button>
            </div>

            <div className="guide-slot" ref={guideSlot}/>

            <Tasks/>

            <div className="footer">
                <UpdateNotice/>
                {!guide && <button className="rail-item" onClick={onShowGuide}><span className="with-icon"><LifeBuoy/>Show the guide</span></button>}
                <button className="rail-item" onClick={onSwitchShop}><span className="with-icon"><Store/>Switch print shop</span></button>
                <button className="rail-item" aria-current={profilesSelected ? 'page' : undefined} onClick={onSelectProfiles}><span className="with-icon"><SlidersHorizontal/>Processing profiles</span></button>
            </div>
        </nav>
    );
}

// Orders of every shop share one folder, so a name must be free in all of them.
export function orderNameProblem(name: string, orders: Order[], shop: Shop | undefined) {
    const taken = orders.find(order => order.name === name);
    return !isValidOrderName(name)
        ? 'Use a name without \\ / : * ? " < > | and without spaces at the ends.'
        : taken ? `An order with this name exists already${taken.shop === shop ? '' : ` for ${SHOPS[taken.shop].name}`}.` : undefined;
}

function describe(order: Order) {
    const game = order.tcg === 'magic' ? '' : `${TCG_NAMES[order.tcg]}, `;
    if (order.cards.length === 0) return `${game}${order.decks.some(deck => isBuiltDeckUrl(deck.url)) ? 'no cards yet' : 'not imported'}`;
    const packs = buildPacks(order).packs.length;
    const unit = order.shop === 'meinspiel' ? 'pack' : order.shop === 'home' ? 'page' : 'deck';
    return `${game}${packs === 1 ? `1 ${unit}` : `${packs} ${unit}s`}`;
}
