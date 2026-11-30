import { useEffect, useState } from "react";
import { ArrowUpDown, Search } from "lucide-react";
import type { OrderCard, ScryfallCard } from "../../../../src/model.js";
import type { MpcfillCard } from "../../../../src/clients/mpcfill.js";
import { filterMpcfillImages, type MpcfillSort, type NsfwImages, passesNsfw, sortMpcfillImages } from "../../../../src/mpcfill/filter.js";
import type { Recognition } from "../../../../src/mpcfill/recognise.js";
import { mpcfillImage } from "../../../../src/pipeline/packs.js";
import { api, errorMessage } from "../api.js";
import { useStoredState } from "../useStoredState.js";
import { ProgressBar } from "./ProgressBar.js";
import type { Progress } from "../useProgress.js";
import { printingsOf } from "./PrintingCandidates.js";

interface Props {
    card: OrderCard;
    face: 'front' | 'back';
    selected: string | undefined;
    large: boolean;
    // The printing is set when the image shows another printing than the card's.
    onSelect(image: MpcfillCard, printing: ScryfallCard | undefined): void;
    onUse(image: MpcfillCard, printing: ScryfallCard | undefined): void;
}

interface Found {
    printings: ScryfallCard[];
    images: MpcfillCard[];
    recognitions: Record<string, Recognition>;
}

const SCANS = 100;
const IMAGES = 50;

const SORTS: [MpcfillSort, string][] = [
    ['ranked', 'As MPC Autofill ranks them'],
    ['dpi', 'Highest resolution first'],
    ['source', 'Source'],
    ['name', 'Name']
];

const MINIMUM_DPIS = [0, 300, 600, 800, 1200];

// Comparisons that ran to the end, so going back to a card shows its images at once.
// They do not depend on the card's printing, only on what is searched.
const finished = new Map<string, Found>();

export function mpcfillSearchKey(card: OrderCard, face: 'front' | 'back') {
    return JSON.stringify([card.name, card.isToken, card.printing?.lang, face]);
}

export function MpcfillCandidates({ card, face, selected, large, onSelect, onUse }: Props) {
    const key = mpcfillSearchKey(card, face);
    const [printings, setPrintings] = useState(() => finished.get(key)?.printings ?? []);
    const [images, setImages] = useState(() => finished.get(key)?.images);
    const [recognitions, setRecognitions] = useState(() => finished.get(key)?.recognitions ?? {});
    const [progress, setProgress] = useState<Progress>();
    const [error, setError] = useState<string>();
    const [query, setQuery] = useState('');
    const [sources, setSources] = useState<string[]>([]);
    const [tags, setTags] = useState<string[]>([]);
    const [minimumDpi, setMinimumDpi] = useStoredState('mpcfill-minimum-dpi', 0);
    const [hideUnofficial, setHideUnofficial] = useStoredState('mpcfill-hide-unofficial', false);
    const [nsfw, setNsfw] = useStoredState<NsfwImages>('mpcfill-nsfw', 'hide');
    const [sort, setSort] = useStoredState<MpcfillSort>('mpcfill-sort', 'ranked');

    useEffect(() => {
        if (finished.has(key)) return;
        let closed = false;
        void (async () => {
            const [found, candidates] = await Promise.all([printingsOf(card), api.searchMpcfill(card, face)]);
            if (closed) return;
            setPrintings(found);
            setImages(candidates);

            const total = found.length + candidates.length;
            for (let i = 0; i < found.length && candidates.length > 0 && !closed; i += SCANS) {
                setProgress({ done: i, total, message: `Loading the Scryfall scans of ${found.length} printings` });
                await api.loadPrintingScans(face, found.slice(i, i + SCANS));
            }
            const all: Record<string, Recognition> = {};
            for (let i = 0; i < candidates.length && !closed; i += IMAGES) {
                setProgress({ done: found.length + i, total, message: `Comparing ${candidates.length} images with the printings` });
                Object.assign(all, await api.recogniseMpcfill(face, found, candidates.slice(i, i + IMAGES)));
                if (closed) return;
                setRecognitions({ ...all });
            }
            if (closed) return;
            setProgress(undefined);
            finished.set(key, { printings: found, images: candidates, recognitions: all });
        })().catch(e => !closed && setError(errorMessage(e)));
        return () => {
            closed = true;
        };
    }, [key]);

    const current = card.printing?.id;
    const recognised = (images ?? []).filter(image => recognitions[image.identifier] !== undefined);
    const shown = filterMpcfillImages(recognised, { query, sources, tags, minimumDpi, hideUnofficial, nsfw }, recognitions);
    // Images left out for being NSFW or not neither count for the sources nor offer their tags.
    const offered = (images ?? []).filter(image => passesNsfw(image, nsfw));
    const shows = (image: MpcfillCard) => recognitions[image.identifier]!.printings;
    const matching = sortMpcfillImages(shown.filter(image => current !== undefined && shows(image).includes(current))
        .sort((a, b) => Number(shows(b)[0] === current) - Number(shows(a)[0] === current)), sort);
    const elsewhere = sortMpcfillImages(shown.filter(image => shows(image).length > 0 && (current === undefined || !shows(image).includes(current))), sort);
    const unknown = sortMpcfillImages(shown.filter(image => shows(image).length === 0), sort);
    const printingOf = (image: MpcfillCard) => printings.find(printing => printing.id === shows(image)[0]);
    const tile = (image: MpcfillCard, printing?: ScryfallCard) => (
        <MpcfillTile key={image.identifier} image={image} printing={printing} unofficial={recognitions[image.identifier]!.unofficial} large={large}
                     isCurrent={card.mpcfill?.[face] === image.identifier} isSelected={selected === image.identifier}
                     onSelect={() => onSelect(image, printing)} onUse={() => onUse(image, printing)}/>
    );

    return (
        <>
            {error && <p className="error">{error}</p>}
            {!images && !error && <ProgressBar progress={undefined} label="Searching MPC Autofill"/>}
            {progress && !error && <ProgressBar progress={progress} label={progress.message}/>}
            {images?.length === 0 && <p className="status">MPC Autofill has no images of this card in its language.</p>}

            {images && images.length > 0 && <>
                <div className="filters">
                    <label className="search">
                        <Search/>
                        <input type="search" placeholder="Name, source or tag" value={query} onChange={e => setQuery(e.target.value)}/>
                    </label>
                    <label className="row">
                        <span className="muted with-icon"><ArrowUpDown/>Sort</span>
                        <select value={sort} onChange={e => setSort(e.target.value as MpcfillSort)}>
                            {SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                    </label>
                    <label className="row">
                        <span className="muted">Resolution</span>
                        <select value={minimumDpi} onChange={e => setMinimumDpi(Number(e.target.value))}>
                            {MINIMUM_DPIS.map(dpi => <option key={dpi} value={dpi}>{dpi === 0 ? 'Any' : `${dpi} dpi or more`}</option>)}
                        </select>
                    </label>
                    <label className="row"><input type="checkbox" checked={hideUnofficial} onChange={e => setHideUnofficial(e.target.checked)}/><span>Hide images tagged as custom</span></label>
                    <label className="row"><input type="checkbox" checked={nsfw !== 'hide'} onChange={e => setNsfw(e.target.checked ? 'show' : 'hide')}/><span>Show NSFW images</span></label>
                    <label className="row"><input type="checkbox" checked={nsfw === 'only'} onChange={e => setNsfw(e.target.checked ? 'only' : 'show')}/><span>Only NSFW images</span></label>
                </div>
                <ChipFilter label="Sources" values={offered.map(image => image.sourceName)} chosen={sources} onChange={setSources}/>
                <ChipFilter label="Tags" values={offered.flatMap(image => image.tags)} chosen={tags} onChange={setTags}/>
                <p className="status">{shown.length} of {recognised.length} images shown.</p>

                <h3>Matches this printing ({matching.length})</h3>
                <div className="printing-grid">{matching.map(image => tile(image))}</div>

                <h3>Shows another printing ({elsewhere.length})</h3>
                <p className="status">Using one of these also changes the printing of the card.</p>
                <div className="printing-grid">{elsewhere.map(image => tile(image, printingOf(image)))}</div>

                <details>
                    <summary>Not recognised: custom art, other frames and art no printing has ({unknown.length})</summary>
                    <div className="printing-grid">{unknown.map(image => tile(image))}</div>
                </details>
            </>}
        </>
    );
}

// The values with how many images have them, the most common first.
function ChipFilter({ label, values, chosen, onChange }: { label: string, values: string[], chosen: string[], onChange(chosen: string[]): void }) {
    const counts = new Map<string, number>();
    values.forEach(value => counts.set(value, (counts.get(value) ?? 0) + 1));
    if (counts.size === 0) return null;

    return (
        <details className="chip-filter">
            <summary>{label}{chosen.length > 0 ? ` (${chosen.length} chosen)` : ''}</summary>
            <div className="chips" role="group" aria-label={label}>
                {[...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value, count]) => (
                    <button key={value} className="chip" aria-pressed={chosen.includes(value)}
                            onClick={() => onChange(chosen.includes(value) ? chosen.filter(c => c !== value) : [...chosen, value])}>{value} ({count})</button>
                ))}
            </div>
        </details>
    );
}

function MpcfillTile({ image, printing, unofficial, large, isCurrent, isSelected, onSelect, onUse }: {
    image: MpcfillCard, printing: ScryfallCard | undefined, unofficial: boolean, large: boolean, isCurrent: boolean, isSelected: boolean, onSelect(): void, onUse(): void
}) {
    return (
        <button className={`printing${isCurrent ? ' current' : ''}`} aria-pressed={isSelected} title={image.name} onClick={onSelect} onDoubleClick={onUse}>
            <img src={mpcfillImage(image.identifier, large ? 'large' : 'small')} alt="" loading="lazy"/>
            {isCurrent && <span className="printing-current">Current image</span>}
            <span className="printing-set">{image.sourceName}</span>
            {printing && <span className="meta">{printing.set.toUpperCase()} #{printing.collector_number}</span>}
            <span className="badges">
                <span className="badge">{image.dpi} dpi</span>
                {unofficial && <span className="badge warning">Tagged as custom</span>}
            </span>
        </button>
    );
}
