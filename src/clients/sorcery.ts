const headers = { "Accept": "application/json", "User-Agent": "BlackLotusPress/1.0" };

// The images of the released cards, named after their printings like "002-arid_desert-b-s.png". sorcerytcg.com asks for
// its images to come from this public folder, not from its own servers.
const IMAGE_FOLDER = '17IrJkRGmIU9fDSTU2JQEU9JlFzb5liLJ';

export interface SorceryDeckEntry {
    id: string;
    board: 'Avatar' | 'Main' | 'Collection' | 'Maybeboard';
    quantity: number;
    card: { name: string };
    // Like "002-arid_desert-b-s": the set, the card, the product and the finish.
    printing: { slug: string };
}

export interface SorceryDeck {
    name: string;
    decklist: SorceryDeckEntry[];
}

interface SorceryCard {
    name: string;
    printings: { slug: string, meta: { finish: 'Standard' | 'Foil' | 'Rainbow' } }[];
}

// A failed load is tried again next time.
function once<T>(load: () => Promise<T>): () => Promise<T> {
    let loading: Promise<T> | undefined;
    return () => loading ??= load().catch(e => {
        loading = undefined;
        throw e;
    });
}

// The deck builder of sorcerytcg.com, formerly curiosa.io, loads its decks from this API of its own.
export async function getSorceryDeck(url: string, signal?: AbortSignal): Promise<SorceryDeck> {
    const id = new URL(url.startsWith('http') ? url : `https://${url}`).pathname.split('/')[2];
    const input = encodeURIComponent(JSON.stringify({ json: { id } }));
    const response = await fetch(`https://sorcerytcg.com/api/trpc/deck.get?input=${input}`, { headers, ...(signal ? { signal } : {}) });
    if (!response.ok) throw new Error(`sorcerytcg.com could not load the deck (${response.status}). Is it public?`);
    return (await response.json() as { result: { data: { json: SorceryDeck } } }).result.data.json;
}

// The API asks to be synchronised now and then rather than asked live, so its cards are loaded once while the app runs.
const sorceryCards = once(async () => {
    const response = await fetch('https://api.sorcerytcg.com/api/cards', { headers });
    if (!response.ok) throw new Error(`Loading the Sorcery cards from sorcerytcg.com failed (${response.status})`);
    return await response.json() as SorceryCard[];
});

// The Drive file ids of the images by printing; the embedded view of the folder lists all its files on one page.
const sorceryImages = once(async () => {
    const response = await fetch(`https://drive.google.com/embeddedfolderview?id=${IMAGE_FOLDER}`, { headers: { "User-Agent": headers["User-Agent"] } });
    if (!response.ok) throw new Error(`Listing the Sorcery card images on Google Drive failed (${response.status})`);
    const html = await response.text();
    return new Map([...html.matchAll(/id="entry-([\w-]+)"[\s\S]*?class="flip-entry-title">([\w-]+)\.png</g)].map(([, id, slug]) => [slug!, id!]));
});

function imageUrl(driveId: string) {
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}`;
}

export async function findSorceryImage(slug: string): Promise<string | undefined> {
    const id = (await sorceryImages()).get(slug);
    return id && imageUrl(id);
}

// The printings of the card that have an image, in the order of the API; the foils are left out, as they show the same picture.
export async function searchSorceryPrintings(name: string): Promise<{ slug: string, image: string }[]> {
    const [cards, images] = await Promise.all([sorceryCards(), sorceryImages()]);
    const card = cards.find(candidate => candidate.name.toLowerCase() === name.toLowerCase());
    return (card?.printings ?? [])
        .filter(printing => printing.meta.finish === 'Standard' && images.has(printing.slug))
        .map(printing => ({ slug: printing.slug, image: imageUrl(images.get(printing.slug)!) }));
}
