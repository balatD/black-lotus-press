import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { DeckData, DefaultOrder, DefaultProfile, type Order, type OrderCard, type ScryfallCard } from "../../src/model.js";
import { buildPacks, cardFaces, packsFingerprint } from "../../src/pipeline/packs.js";
import { settingsFingerprint } from "../../src/pipeline/processImages.js";
import { setDataRoot } from "../../src/config/paths.js";
import { tcgImageFile } from "../../src/clients/tcgImages.js";

const MAIN = path.resolve('out/main/index.js');
const KURIBOH_IMAGE = 'https://images.ygoprodeck.com/images/cards/40640057.jpg';

let app: ElectronApplication;
let window: Page;
let root: string;
const consoleErrors: string[] = [];

function card(id: string, quantity: number): OrderCard {
    return { id, deck: 'https://moxfield.com/decks/test', board: 'mainboard', name: `Card ${id}`, quantity, isToken: false, excluded: false, customImage: { front: `${id}.png` } };
}

// A data URL, because the card editor shows the scans and a scan that fails to load logs an error.
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function pricedPrinting(id: string, eur: string): ScryfallCard {
    return {
        id, name: `Card ${id}`, set: 'tst', collector_number: '1', lang: 'en', full_art: false, frame: '2015', type_line: 'Artifact', layout: 'normal',
        image_uris: { small: PIXEL, normal: PIXEL, large: PIXEL, png: PIXEL, art_crop: PIXEL, border_crop: PIXEL }, prices: { eur }
    };
}

// The unpackaged app uses its working folder as data root, so a temp folder isolates the test.
before(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'proxy-forge-e2e-'));
    const order = {
        ...DefaultOrder,
        name: 'test',
        cardBack: '',
        decks: [{ url: 'https://moxfield.com/decks/test', data: [DeckData.MainBoard], name: 'Test deck' }],
        cards: [{ ...card('a', 30), printing: pricedPrinting('a', '2.00') }, card('b', 20)],
        uploaded: { at: '2026-10-08T12:00:00.000Z', games: [{ id: 123, name: 'test - Deck 1/1', saved: true, url: 'https://www.meinspiel.de/konfigurator/game/123?tid=10098' }] }
    };
    await fs.mkdir(path.join(root, 'config', 'orders'), { recursive: true });
    await fs.mkdir(path.join(root, 'config', 'profiles'), { recursive: true });
    await fs.writeFile(path.join(root, 'config', 'orders', 'test.json'), JSON.stringify(order));
    // Made for notmpc.eu, which closed.
    const notmpcOrder = { ...DefaultOrder, name: 'eu deck', shop: 'notmpc', cardBack: '', cards: [card('a', 60)] };
    await fs.writeFile(path.join(root, 'config', 'orders', 'eu deck.json'), JSON.stringify(notmpcOrder));
    const printerstudioOrder = { ...DefaultOrder, name: 'studio deck', shop: 'printerstudio', cardBack: '', cards: [card('a', 55)] };
    await fs.writeFile(path.join(root, 'config', 'orders', 'studio deck.json'), JSON.stringify(printerstudioOrder));
    const travelOrder = { ...DefaultOrder, name: 'travel deck', cardBack: '', cards: [card('a', 3)] };
    // 52 cards and a token leave two slots of the pack blank.
    const tokenOrder = { ...DefaultOrder, name: 'token deck', cardBack: '', cards: [card('a', 52), { ...card('b', 1), id: 't', name: 'Treasure', board: 'tokens', isToken: true }] };
    await fs.writeFile(path.join(root, 'config', 'orders', 'token deck.json'), JSON.stringify(tokenOrder));
    // A token added in the app belongs to no deck.
    // 50 cards and two tokens leave three slots of the pack blank.
    const fillOrder = { ...DefaultOrder, name: 'fill deck', cardBack: '', cards: [card('a', 50),
        { ...card('b', 1), id: 't1', name: 'Treasure', board: 'tokens', isToken: true }, { ...card('b', 1), id: 't2', name: 'Clue', board: 'tokens', isToken: true }] };
    await fs.writeFile(path.join(root, 'config', 'orders', 'fill deck.json'), JSON.stringify(fillOrder));
    const filterOrder = { ...DefaultOrder, name: 'filter deck', cardBack: '', cards: [card('a', 2),
        { ...card('b', 1), id: 'treasure', name: 'Treasure', board: 'tokens', isToken: true },
        { ...card('a', 1), id: 'off', name: 'Off card', excluded: true },
        { ...card('c', 1), customImage: undefined, printing: { ...pricedPrinting('c', '1.00'), image_status: 'lowres' } }] };
    await fs.writeFile(path.join(root, 'config', 'orders', 'filter deck.json'), JSON.stringify(filterOrder));
    // Own images on both faces and a full pack, so it prints without a card back or blank cards.
    const oneClickOrder = { ...DefaultOrder, name: 'one click deck', cardBack: '', cards: [{ ...card('a', 55), customImage: { front: 'a.png', back: 'b.png' } }] };
    await fs.writeFile(path.join(root, 'config', 'orders', 'one click deck.json'), JSON.stringify(oneClickOrder));
    await fs.writeFile(path.join(root, 'config', 'orders', 'rename deck.json'), JSON.stringify({ ...DefaultOrder, name: 'rename deck', cardBack: '', cards: [card('a', 2)] }));
    // Its upload stopped after the first of two packs; unprocessed images have the version ''.
    const resumeOrder = { ...DefaultOrder, name: 'resume deck', cardBack: '', cards: [card('a', 60)] };
    const firstGame = { id: 7, name: 'resume deck - Deck 1/2', saved: true, url: 'https://www.meinspiel.de/konfigurator/game/7?tid=10098' };
    await fs.writeFile(path.join(root, 'config', 'orders', 'resume deck.json'), JSON.stringify({
        ...resumeOrder, uploaded: { at: '2026-10-22T10:00:00.000Z', games: [firstGame], fingerprint: packsFingerprint(buildPacks(resumeOrder).packs, '') }
    }));
    const addedOrder = { ...DefaultOrder, name: 'added deck', cardBack: '', cards: [card('a', 3), { ...card('b', 1), id: 'clue', name: 'Clue', deck: '', board: 'tokens', isToken: true }] };
    await fs.writeFile(path.join(root, 'config', 'orders', 'added deck.json'), JSON.stringify(addedOrder));
    await fs.writeFile(path.join(root, 'config', 'orders', 'travel deck.json'), JSON.stringify(travelOrder));
    // Processed, so the order can be saved as an MPC Autofill XML.
    const xmlOrder = { ...DefaultOrder, name: 'xml deck', shop: 'printerstudio' as const, cardBack: '', cards: [card('a', 2)] };
    await fs.writeFile(path.join(root, 'config', 'orders', 'xml deck.json'), JSON.stringify(xmlOrder));
    const xmlFaces = cardFaces(xmlOrder.cards[0]!, xmlOrder)!;
    const xmlCards = path.join(root, 'orders', 'xml deck', 'cards');
    await fs.mkdir(xmlCards, { recursive: true });
    await fs.writeFile(path.join(xmlCards, 'cache.json'), JSON.stringify({ settings: settingsFingerprint(DefaultProfile) }));
    for (const file of [xmlFaces.front.base!, xmlFaces.front.file, xmlFaces.back.base!, xmlFaces.back.file]) {
        await sharp({ create: { width: 815, height: 1110, channels: 3, background: '#3366aa' } }).jpeg().toFile(path.join(xmlCards, file));
    }
    // 10 cards and a token leave 7 slots of the second page empty.
    const homeOrder = { ...DefaultOrder, name: 'home deck', shop: 'home', cardBack: '', cards: [card('a', 10), { ...card('b', 1), id: 't', name: 'Treasure', board: 'tokens', isToken: true }] };
    await fs.writeFile(path.join(root, 'config', 'orders', 'home deck.json'), JSON.stringify(homeOrder));
    // A full page with its images processed, so it can be saved as a PDF.
    const pdfOrder = { ...DefaultOrder, name: 'pdf deck', shop: 'home' as const, cardBack: '', cards: [card('a', 9)] };
    await fs.writeFile(path.join(root, 'config', 'orders', 'pdf deck.json'), JSON.stringify(pdfOrder));
    const pdfFaces = cardFaces(pdfOrder.cards[0]!, pdfOrder)!;
    const pdfCards = path.join(root, 'orders', 'pdf deck', 'cards');
    await fs.mkdir(pdfCards, { recursive: true });
    await fs.writeFile(path.join(pdfCards, 'cache.json'), JSON.stringify({ settings: settingsFingerprint(DefaultProfile) }));
    for (const file of [pdfFaces.front.base!, pdfFaces.front.file, pdfFaces.back.base!, pdfFaces.back.file]) {
        await sharp({ create: { width: 815, height: 1110, channels: 3, background: '#3366aa' } }).jpeg().toFile(path.join(pdfCards, file));
    }
    // A Yu-Gi-Oh order of a pasted list, with its card image in the download cache, so nothing goes over the network.
    const ygoOrder = {
        ...DefaultOrder, name: 'ygo deck', shop: 'home', tcg: 'yugioh', cardBack: '',
        decks: [{ url: 'list:seeded', data: [DeckData.MainBoard, DeckData.Extra, DeckData.SideBoard], name: 'Deck list 1', list: '#main\n40640057' }],
        cards: [{ id: 'kuriboh', deck: 'list:seeded', board: 'mainboard', name: 'Kuriboh', quantity: 9, isToken: false, excluded: false,
            tcgCard: { tcg: 'yugioh', id: 40640057, image: KURIBOH_IMAGE }, imported: { moxfieldId: '40640057', quantity: 9, printingId: '40640057' } }]
    };
    await fs.writeFile(path.join(root, 'config', 'orders', 'ygo deck.json'), JSON.stringify(ygoOrder));
    setDataRoot(root);
    await fs.mkdir(path.dirname(tcgImageFile(KURIBOH_IMAGE)), { recursive: true });
    await sharp({ create: { width: 813, height: 1185, channels: 3, background: '#7a5230' } }).jpeg().toFile(tcgImageFile(KURIBOH_IMAGE));
    await fs.writeFile(path.join(root, 'config', 'profiles', 'default.json'), JSON.stringify(DefaultProfile));
    await fs.mkdir(path.join(root, 'config', 'images'), { recursive: true });
    for (const id of ['a', 'b']) {
        await sharp({ create: { width: 630, height: 880, channels: 3, background: '#3366aa' } }).png().toFile(path.join(root, 'config', 'images', `${id}.png`));
    }

    // The front of card a counts as processed, so the sheet has processed and unprocessed slots.
    const front = cardFaces(order.cards[0]!, order)!.front;
    const cards = path.join(root, 'orders', 'test', 'cards');
    await fs.mkdir(cards, { recursive: true });
    await fs.writeFile(path.join(cards, 'cache.json'), JSON.stringify({ settings: settingsFingerprint(DefaultProfile) }));
    for (const file of [front.base!, front.file]) {
        await sharp({ create: { width: 815, height: 1110, channels: 3, background: '#3366aa' } }).jpeg().toFile(path.join(cards, file));
    }

    app = await electron.launch({ args: [MAIN], cwd: root });
    // Notifications are recorded instead of shown, as the tests' window is rarely the focused one. Linux runners have no notification service.
    await app.evaluate(({ Notification }) => {
        const shown: { title: string, body: string }[] = [];
        Object.assign(globalThis, { shownNotifications: shown });
        Notification.isSupported = () => true;
        Notification.prototype.show = function (this: Electron.Notification) {
            shown.push({ title: this.title, body: this.body });
        };
    });
    window = await app.firstWindow();
    window.on('console', message => message.type() === 'error' && consoleErrors.push(message.text()));
    // The layout depends on the window size, which runners with small screens would shrink.
    await window.setViewportSize({ width: 1400, height: 900 });
    await window.locator('.rail').waitFor();
    // View settings live in the shared browser storage of the app, so earlier runs must not leak in.
    await window.evaluate(() => localStorage.clear());
    await window.reload();
    await skipSplash();
    await chooseShop('meinspiel.de');
});

// A key skips the splash at any moment; a click misses once it fades, which slow runners can reach first.
async function skipSplash() {
    await window.locator('.splash').waitFor();
    await window.keyboard.press('Escape');
    await window.locator('.splash').waitFor({ state: 'detached' });
}

async function chooseShop(name: string) {
    await window.locator('.shop-picker').getByRole('button', { name }).click();
    await window.locator('.shop-picker').waitFor({ state: 'detached' });
}

test('the splash screen shows the press card and gives way to the choice of shop', async () => {
    await window.reload();
    await window.getByText('Black Lotus Press', { exact: true }).first().waitFor();
    await window.locator('.splash-hero').waitFor();
    await skipSplash();
    await chooseShop('meinspiel.de');
});

after(async () => {
    // A pending save holds back the close, which Playwright reports as a dialog Electron never shows.
    window?.on('dialog', dialog => void dialog.dismiss().catch(() => {}));
    await app?.close();
});

test('the order list shows the order with its pack count', async () => {
    const item = window.getByRole('button', { name: /test/ });
    await item.waitFor();

    assert.match(await item.innerText(), /1 pack/);
});

test('the order list finds orders by name', async () => {
    const search = window.getByPlaceholder('Find an order');
    await search.fill('deck');
    await window.getByRole('button', { name: /travel deck/ }).waitFor();
    assert.equal(await window.getByRole('button', { name: /^test/ }).count(), 0);

    await search.fill('');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('opening an order shows its cards with a summary', async () => {
    await window.getByRole('button', { name: /test/ }).click();

    await window.getByText(/50 cards fill 1 pack of 55/).waitFor();
    assert.equal(await window.locator('.card-row').count(), 2);
});

test('the summary strikes out what the printed cards are worth before the pack price', async () => {
    // Amounts are written in the system's locale, e.g. "60,00 €" or "€60.00".
    const [value, pack] = await window.evaluate(() => [60, 19.95].map(amount => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' }).format(amount)));

    assert.equal((await window.locator('.summary .headline').innerText()).replace(/\s/g, ' '), `50 cards fill 1 pack of 55, about ${value} ${pack} plus shipping.`.replace(/\s/g, ' '));
    assert.equal(await window.locator('.summary .headline s').innerText(), value);
});

test('switching a card off updates the summary', async () => {
    await window.locator('.card-row', { hasText: 'Card b' }).getByLabel('Print').uncheck();

    await window.getByText(/30 cards fill 1 pack of 55/).waitFor();
    await window.getByText('1 card is switched off.').waitFor();
});

test('the cards can be shown as a zoomable grid', async () => {
    await window.getByRole('button', { name: 'Cards', exact: true }).click();
    assert.equal(await window.locator('.card-grid .card-tile').count(), 2);

    const width = () => window.locator('.card-tile').first().evaluate(tile => tile.getBoundingClientRect().width);
    const before = await width();
    await window.getByRole('button', { name: 'Bigger cards' }).click();
    assert.ok(await width() > before, 'the cards get bigger');

    await window.getByRole('button', { name: 'List', exact: true }).click();
    await window.locator('.card-list').waitFor();
});

test('a card opens in the card editor, which steps through the cards', async () => {
    await window.getByRole('button', { name: 'Cards', exact: true }).click();
    await window.locator('.card-tile .tile-image').first().click();
    const editor = window.locator('.card-editor');
    await editor.getByRole('heading', { name: 'Card a' }).waitFor();

    assert.equal(await editor.getByRole('button', { name: 'Own image', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.match(await editor.locator('.stage-frame img').first().getAttribute('src') ?? '', /^preview:\/\/image\/a\.png/);

    await window.keyboard.press('PageDown');
    await editor.getByRole('heading', { name: 'Card b' }).waitFor();
    await editor.getByRole('button', { name: 'Previous card' }).click();
    await editor.getByRole('heading', { name: 'Card a' }).waitFor();

    await window.keyboard.press('Escape');
    await editor.waitFor({ state: 'detached' });
    await window.getByRole('button', { name: 'List', exact: true }).click();
});

test('the card editor compares the image with the Scryfall scan', async () => {
    await window.locator('.card-row', { hasText: 'Card a' }).locator('.card-name').click();
    const editor = window.locator('.card-editor');
    await editor.getByRole('button', { name: 'Printings', exact: true }).click();

    await window.keyboard.press('c');

    await editor.locator('.stage-frame').nth(1).waitFor();
    assert.equal(await editor.locator('.stage-frame').count(), 2);
    await window.keyboard.press('Escape');
    await editor.waitFor({ state: 'detached' });
});

test('the print tab shows the pack as a sheet of 55 cards', async () => {
    await window.getByRole('tab', { name: 'Print' }).click();

    await window.getByText('1 of 3 images are ready (300 dpi, no upscaling).').waitFor();
    assert.equal(await window.locator('.sheet .slot').count(), 55);
    assert.equal(await window.locator('.sheet .slot.blank').count(), 25);
});

test('the brightness slider changes the sheet preview right away, also of processed cards', async () => {
    const image = window.locator('.sheet .slot img').first();
    const filter = () => image.evaluate(image => image.style.filter);
    assert.match(await image.getAttribute('src') ?? '', /\/base-/);
    assert.match(await filter(), /brightness\(1\.1\)/);

    await window.getByRole('slider', { name: /Brightness/ }).fill('125');

    for (let attempt = 0; attempt < 20 && !(await filter()).includes('brightness(1.25)'); attempt++) await window.waitForTimeout(100);
    assert.match(await filter(), /brightness\(1\.25\)/);
});

test('a card of the sheet opens large with front and back', async () => {
    await window.locator('.sheet .slot-button').first().click();

    await window.getByText('Card 1 of 55 in pack 1, brightness 125 %, contrast 100 %').waitFor();
    assert.equal(await window.locator('.slot-faces figure').count(), 2);
    await window.keyboard.press('Escape');
});

test('a processed card can be processed again from its large view', async () => {
    await window.locator('.sheet .slot-button').first().click();
    const front = window.locator('.slot-dialog .slot-faces figure').first();
    const src = () => front.locator('img').getAttribute('src');
    const before = await src();
    assert.match(before ?? '', /base-custom-a\.jpg/);

    await front.getByRole('button', { name: 'Process again' }).click();

    for (let attempt = 0; attempt < 120 && (await src() === before || !(await src())?.includes('base-custom-a.jpg')); attempt++) await window.waitForTimeout(500);
    assert.notEqual(await src(), before, 'the large view shows the new image');
    await front.getByRole('button', { name: 'Process again' }).waitFor();
    await window.keyboard.press('Escape');
});

test('all images of the order can be processed again at once', async () => {
    const base = path.join(root, 'orders', 'test', 'cards', 'base-custom-a.jpg');
    const before = (await fs.stat(base)).mtimeMs;
    window.once('dialog', dialog => void dialog.accept());

    await window.getByRole('button', { name: 'Process all again' }).click();

    const modified = async () => (await fs.stat(base).catch(() => undefined))?.mtimeMs ?? before;
    for (let attempt = 0; attempt < 120 && await modified() === before; attempt++) await window.waitForTimeout(500);
    assert.ok(await modified() > before, 'the base image was made anew');
    await window.getByRole('button', { name: 'Process all again' }).waitFor({ timeout: 60000 });
});

test('the images that failed to process are marked on the sheet and can be tried again', async () => {
    // The order has no card back, so its image fails to process.
    await window.getByRole('tab', { name: 'Backs' }).click();
    const failed = window.locator('.sheet .slot.failed .slot-button');
    await failed.first().waitFor();
    assert.match(await failed.first().getAttribute('title') ?? '', /card back/);

    await window.getByRole('button', { name: 'Retry the failed images' }).click();
    await window.getByRole('button', { name: 'Process all again' }).waitFor({ timeout: 60000 });
    await failed.first().waitFor();
    await window.getByRole('tab', { name: 'Fronts' }).click();
});

test('the card editor shows the processed image of a card next to the Scryfall scan, and processes a single card on request', async () => {
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.getByRole('button', { name: 'List', exact: true }).click();
    await window.locator('.card-row', { hasText: 'Card a' }).locator('.card-name').click();
    const editor = window.locator('.card-editor');
    await editor.getByRole('button', { name: 'Processed', exact: true }).click();
    await editor.locator('.stage-frame').nth(1).waitFor();
    await editor.getByText('Processed, 300 dpi').waitFor();
    await editor.getByText('Scryfall scan of TST #1').waitFor();
    assert.match(await editor.locator('.stage-frame img').first().getAttribute('src') ?? '', /base-custom-a\.jpg/);
    await editor.getByRole('button', { name: 'Close' }).click();

    await window.getByRole('button', { name: /token deck/ }).click();
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.locator('.card-row', { hasText: 'Card a' }).locator('.card-name').click();
    await editor.getByRole('button', { name: 'Process this card' }).click();
    await editor.getByRole('button', { name: 'Processed', exact: true }).and(window.locator('[aria-pressed="true"]')).waitFor({ timeout: 60000 });
    await editor.locator('.stage-frame').nth(1).waitFor();
    await editor.getByRole('button', { name: 'Close' }).click();
    await window.getByRole('button', { name: /^test/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();
});

test('the print tab links the decks of the last upload on meinspiel.de', async () => {
    const link = window.getByRole('link', { name: 'test - Deck 1/1' });

    assert.equal(await link.getAttribute('href'), 'https://www.meinspiel.de/konfigurator/game/123?tid=10098');
    assert.equal(await window.getByRole('link', { name: 'your meinspiel.de account' }).getAttribute('href'), 'https://www.meinspiel.de/mein-konto');
});

test('the setup tab shows the deck', async () => {
    await window.getByRole('tab', { name: 'Setup' }).click();

    await window.getByRole('heading', { name: 'test' }).waitFor();
    await window.getByText('Test deck').waitFor();
    assert.equal(await window.getByLabel('MPC Autofill card back ID').isVisible(), false, 'the card back has a section of its own');
    await window.getByRole('tab', { name: 'Card back' }).click();
    assert.equal(await window.getByLabel('MPC Autofill card back ID').inputValue(), '');
    await window.getByRole('tab', { name: 'Deck', exact: true }).click();
});

test('the steps of an imported order are ticked, and the bar below them leads on to printing', async () => {
    assert.equal(await window.locator('[role="tab"] .step-done').count(), 2);
    await window.getByRole('button', { name: 'Next: Cards' }).click();
    await window.locator('.summary').waitFor();
    await window.getByText('Next, process the images and upload them to meinspiel.de.').waitFor();
    await window.getByRole('button', { name: 'Next: Print' }).click();
    await window.getByText(/of \d+ images are ready/).waitFor();
    assert.equal(await window.locator('.next-step').count(), 0);
});

test('a new order starts at its decks, offers the boards of the pasted deck, and its empty steps lead back there', async () => {
    await window.getByRole('button', { name: 'New order' }).click();
    assert.equal(await window.getByRole('group', { name: 'Card game' }).count(), 0, 'meinspiel.de prints Magic only');
    await window.getByPlaceholder('Order name').fill('guided');
    await window.getByRole('group', { name: 'Deck' }).getByRole('button', { name: 'Moxfield or Archidekt link' }).click();
    await window.getByRole('button', { name: 'Create order' }).click();
    await window.getByRole('heading', { name: 'guided' }).waitFor();
    assert.equal(await window.locator('[role="tab"] .step-done').count(), 0);
    assert.equal(await window.locator('.next-step').count(), 0);

    await window.getByPlaceholder(/moxfield\.com/).fill('https://archidekt.com/decks/1');
    assert.deepEqual(await window.locator('.new-deck .boards label').allInnerTexts(), ['Main board', 'Sideboard', 'Tokens', 'Considering']);
    await window.getByRole('button', { name: 'Add and import' }).waitFor();

    for (const step of ['Cards', 'Print']) {
        await window.getByRole('tab', { name: step }).click();
        await window.getByRole('button', { name: 'Go to Setup' }).click();
        await window.getByRole('heading', { name: 'Decks' }).waitFor();
    }
});

test('the profiles screen lists the profile', async () => {
    await window.getByRole('button', { name: 'Processing profiles' }).click();

    await window.getByRole('tab', { name: 'default' }).waitFor();
    assert.equal(await window.getByLabel('Resolution', { exact: true }).inputValue(), '300');
});

test('a profile opens from an order, is copied and renamed with the order on it, asks before unsaved changes are dropped, and updates the order', async () => {
    const answer = (accept: boolean) => {
        const asked = new Promise<string>(resolve => window.once('dialog', dialog => {
            resolve(dialog.message());
            void (accept ? dialog.accept() : dialog.dismiss());
        }));
        return asked;
    };
    await window.locator('.rail').getByRole('button', { name: /travel deck/ }).click();
    await window.getByRole('tab', { name: 'Setup' }).click();
    await window.getByRole('tab', { name: 'Settings' }).click();
    await window.getByText('300 dpi, no upscaling, copyright line kept.', { exact: false }).waitFor();
    await window.getByRole('button', { name: 'Edit profile' }).click();
    await window.getByRole('tab', { name: 'default', selected: true }).waitFor();

    await window.getByRole('button', { name: 'Copy profile' }).click();
    await window.getByLabel('Name of the copy').fill('Default');
    await window.getByText('A profile with this name exists already.').waitFor();
    await window.getByLabel('Name of the copy').fill('crisp');
    await window.getByRole('button', { name: 'Copy', exact: true }).click();
    await window.getByRole('tab', { name: 'crisp', selected: true }).waitFor();
    await window.getByRole('button', { name: 'Back to travel deck' }).click();
    await window.getByLabel('Processing profile').selectOption('crisp');

    await window.getByRole('button', { name: 'Edit profile' }).click();
    await window.getByLabel('Name', { exact: true }).fill('sharp');
    await window.getByRole('button', { name: 'Save profile' }).click();
    await window.getByRole('tab', { name: 'sharp', selected: true }).waitFor();
    assert.equal(await window.getByRole('tab', { name: 'crisp' }).count(), 0);
    assert.deepEqual((await fs.readdir(path.join(root, 'config', 'profiles'))).sort(), ['default.json', 'sharp.json']);
    assert.equal(JSON.parse(await fs.readFile(path.join(root, 'config', 'orders', 'travel deck.json'), 'utf-8')).profile.name, 'sharp');

    await window.getByLabel('Resolution', { exact: true }).fill('600');
    const dropping = answer(false);
    await window.getByRole('tab', { name: 'default' }).click();
    assert.match(await dropping, /^Drop the unsaved changes of the profile "sharp"\?/);
    const leaving = answer(false);
    await window.locator('.rail').getByRole('button', { name: /travel deck/ }).click();
    assert.match(await leaving, /^Leave the processing profile without saving/);
    await window.getByRole('tab', { name: 'sharp', selected: true }).waitFor();

    await window.getByRole('button', { name: 'Save profile' }).click();
    await window.getByText('1 order uses older settings of this profile: travel deck.').waitFor();
    await window.getByRole('button', { name: 'Update it' }).click();
    await window.getByText('older settings of this profile').waitFor({ state: 'detached' });
    await window.getByRole('button', { name: 'Back to travel deck' }).click();
    await window.getByText('600 dpi, no upscaling, copyright line kept.', { exact: false }).waitFor();
});

test('the shops are meinspiel.de, printerstudio.de and the home printer, and an order made for notmpc.eu carries on at printerstudio.de', async () => {
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    assert.deepEqual(await window.locator('.shop-picker .shop img').evaluateAll(logos => logos.map(logo => logo.getAttribute('alt'))),
        ['meinspiel.de', 'printerstudio.de', 'Home printer']);

    await chooseShop('printerstudio.de');
    await window.getByRole('button', { name: /eu deck/ }).click();
    await window.getByText(/60 cards fill 1 deck of up to 72/).waitFor();

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('printerstudio.de orders come in its deck sizes, with the way to send them', async () => {
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('printerstudio.de');

    await window.getByRole('button', { name: /studio deck/ }).click();
    await window.getByText(/55 cards fill 1 deck of up to 72/).waitFor();
    await window.getByRole('tab', { name: 'Print' }).click();
    await window.getByRole('button', { name: 'Send to printerstudio.de' }).waitFor();
    // The orders of the other shops stay in their lists.
    assert.equal(await window.getByRole('button', { name: /one click deck/ }).count(), 0);

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /test/ }).waitFor();
});

test('home printer orders lay the fronts out on pages, ask for tokens to fill the last one, and save a PDF that opens', async () => {
    const target = path.join(root, 'cards.pdf');
    await app.evaluate(({ dialog, shell }, filePath) => {
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as typeof dialog.showSaveDialog;
        shell.openPath = (async (file: string) => {
            Object.assign(globalThis, { openedPath: file });
            return '';
        }) as typeof shell.openPath;
    }, target);
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('Home printer');

    await window.getByRole('button', { name: /home deck/ }).click();
    await window.getByText('11 cards fill 2 pages of A4.').waitFor();
    await window.getByText(/7 slots of page 2 stay blank/).waitFor();
    await window.getByRole('tab', { name: 'Print' }).click();
    await window.getByText('Page 1 of 2').waitFor();
    assert.equal(await window.locator('.home-slot').count(), 9);
    assert.equal(await window.getByRole('button', { name: 'Save PDF' }).isDisabled(), true, 'the images are not processed');
    await window.getByText(/7 slots on the last page stay empty/).waitFor();

    const guides = window.getByLabel('Page guides');
    const drawing = window.locator('.home-guides path');
    const drawn = (selector: string) => window.locator(`.home-guides path${selector}`).waitFor({ state: 'attached' });
    await guides.selectOption({ label: 'Lines from the paper edges to the cards' });
    assert.equal(await window.getByLabel('Crop mark length').count(), 0, 'only crop marks have a length');
    await window.getByLabel('Guide colour').selectOption({ label: 'Black' });
    await window.getByLabel('Guide style').selectOption({ label: 'Dashed' });
    await window.locator('.home-guides[stroke="#000000"][stroke-dasharray="2 1"]').waitFor();
    // The first edge line runs from the top edge of the paper down to the first card.
    await drawn('[d^="M10.5 0L10.5 16.5"]');
    await window.getByLabel('Card guides').selectOption({ label: 'At the corners of every card' });
    await window.getByLabel('Card guide corners').selectOption({ label: 'Round, like the card' });
    await window.getByLabel('Card guide placement').selectOption({ label: 'On the cut' });
    await drawn('[d*="A2.5 2.5 0 0 1"]');
    assert.equal((await drawing.getAttribute('d'))?.match(/A2\.5 2\.5/g)?.length, 9 * 4, 'every corner of the 9 cards is round');
    await window.getByLabel('Card guides').selectOption({ label: 'None' });
    await guides.selectOption({ label: 'Crop marks in the margins' });
    await window.getByLabel('Crop mark length').selectOption({ label: '8 mm' });
    await window.getByLabel('Space between cards and crop marks').selectOption({ label: 'None, the marks touch the cards' });
    await window.getByLabel('Guide colour').selectOption({ label: 'Magenta' });
    await window.getByLabel('Guide style').selectOption({ label: 'Solid' });
    // The first crop mark reaches from 8 mm above the first card down to it.
    await drawn('[d^="M10.5 8.5L10.5 16.5"]');

    await window.getByLabel('Sides').selectOption({ label: 'Fronts and backs, to print on both sides' });
    await window.getByRole('button', { name: 'Backs' }).click();
    assert.equal(await window.locator('.home-guides').count(), 0, 'the backs have no guides');
    // The first card is at the left of the fronts and so at the right of the backs, at 136.5 of 210 mm.
    assert.match(await window.locator('.home-slot').first().getAttribute('style') ?? '', /left: 65%/);
    await window.getByRole('button', { name: 'Backs' }).click();
    await window.getByLabel('Sides').selectOption({ label: 'Fronts only' });
    await window.getByRole('button', { name: 'Backs' }).waitFor({ state: 'detached' });
    await window.getByLabel('Darken edges').waitFor();

    await window.getByRole('button', { name: 'Fill with tokens' }).click();
    await window.getByText(/on the last page/).waitFor({ state: 'detached' });
    await window.getByLabel('Cards per page').selectOption({ label: '4 (2 × 2)' });
    await window.getByText('Page 1 of 5').waitFor();
    assert.equal(await window.locator('.home-slot').count(), 4);

    const down = window.getByLabel('Move the cards down');
    const slotTop = async () => Number((await window.locator('.home-slot').first().getAttribute('style'))?.match(/top: ?([\d.]+)%/)?.[1]);
    const moved = await slotTop() + 4 / 297 * 100;
    await down.fill('4');
    for (let attempt = 0; attempt < 20 && Math.abs(await slotTop() - moved) > 0.01; attempt++) await window.waitForTimeout(100);
    assert.ok(Math.abs(await slotTop() - moved) <= 0.01, 'the cards moved down by 4 mm');
    // 2 × 2 cards leave 60.5 mm above and below them on A4, of which the printer's 5 mm and the shortest crop mark of 2 mm stay free.
    await down.fill('400');
    for (let attempt = 0; attempt < 20 && await down.inputValue() !== '53.5'; attempt++) await window.waitForTimeout(100);
    assert.equal(await down.inputValue(), '53.5');
    await window.getByText(/They move up to 53\.5 mm up, 53\.5 mm down and 35 mm to the sides/).waitFor();

    // Nothing shows within 8 mm of the top edge and 6 mm of the bottom edge, which keeps the moved cards and their marks further up as well.
    await window.getByLabel('Offset from the top edge').fill('8');
    await window.getByLabel('Offset from the bottom edge').fill('6');
    const clipPath = () => window.locator('.home-printed').evaluate(element => element.style.clipPath);
    for (let attempt = 0; attempt < 20 && !/ 2\.02/.test(await clipPath()); attempt++) await window.waitForTimeout(100);
    assert.match(await clipPath(), /^inset\(2\.69\d*% 0(px)? 2\.02\d*%( 0(px)?)?\)$/, '8 and 6 of 297 mm, nothing at the sides');
    assert.equal(await down.inputValue(), '52.5');

    await window.getByRole('button', { name: /pdf deck/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();
    await window.getByRole('button', { name: 'Save PDF' }).click();
    await window.getByText(`Saved as ${target}`).waitFor();
    assert.equal(await app.evaluate(() => (globalThis as { openedPath?: string }).openedPath), target);
    assert.equal((await PDFDocument.load(await fs.readFile(target))).getPageCount(), 1);

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('Print… hands the pages of a home printer order to the system print dialog at its paper size', async () => {
    // The dialog cannot be driven, so printing renders what the printer would get into a PDF instead.
    await app.evaluate(({ app: electronApp }) => {
        electronApp.on('web-contents-created', (_event, contents) => {
            contents.print = ((options, callback) => {
                void contents.printToPDF({ preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } }).then(pdf => {
                    Object.assign(globalThis, { printed: { options, pdf: pdf.toString('base64') } });
                    callback?.(true, '');
                });
            }) as typeof contents.print;
        });
    });
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('Home printer');
    await window.getByRole('button', { name: /pdf deck/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();

    await window.getByRole('button', { name: 'Print…' }).click();

    await window.getByText('Sent to the printer.').waitFor();
    const printed = await app.evaluate(() => (globalThis as { printed?: { options: Electron.WebContentsPrintOptions, pdf: string } }).printed!);
    assert.deepEqual(printed.options, { margins: { marginType: 'none' }, pageSize: 'A4', landscape: false });
    const pdf = await PDFDocument.load(Buffer.from(printed.pdf, 'base64'));
    assert.equal(pdf.getPageCount(), 1);
    const { width, height } = pdf.getPage(0).getSize();
    assert.ok(Math.abs(width - 595.28) < 1 && Math.abs(height - 841.89) < 1, `A4 is ${width} × ${height} pt`);

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('the page layout of a home printer order goes as a code to another order, which takes it over', async () => {
    const clipboard = await app.evaluate(({ clipboard }) => clipboard.readText());
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('Home printer');
    await window.getByRole('button', { name: /home deck/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();
    await window.getByLabel('Page guides', { exact: true }).selectOption({ label: 'Cut lines across the page' });
    await window.getByLabel('Card guides', { exact: true }).selectOption({ label: 'All around every card' });
    await window.getByRole('button', { name: 'Copy settings code' }).click();
    await window.getByText('Copied the settings code.').waitFor();
    const code = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.match(code, /^BLP1:/);

    await window.getByRole('button', { name: /pdf deck/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();
    const field = window.getByLabel('Settings code', { exact: true });
    await field.fill('not a code');
    await window.getByRole('button', { name: 'Use code' }).click();
    await window.getByText('This is not a print settings code of Black Lotus Press.').waitFor();
    await field.fill(code);
    await field.press('Enter');
    await window.getByText('Took over the settings of the code.').waitFor();
    assert.equal(await window.getByLabel('Page guides', { exact: true }).inputValue(), 'cut-lines');
    assert.equal(await window.getByLabel('Card guides', { exact: true }).inputValue(), 'full');
    assert.equal(await field.inputValue(), '');

    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), clipboard);
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('the print settings of a home printer order are saved as the default, which new home orders start with and other orders take over', async () => {
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('Home printer');
    await window.getByRole('button', { name: /home deck/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();
    const cardGuides = window.getByLabel('Card guides', { exact: true });
    await cardGuides.selectOption({ label: 'At the corners of every card' });
    await window.getByRole('button', { name: 'Save as default' }).click();
    await window.getByText('Saved as the default for new orders.').waitFor();
    assert.ok(await window.getByRole('button', { name: 'Use default' }).isDisabled(), 'these are the default settings');

    await window.getByRole('button', { name: /pdf deck/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();
    assert.equal(await cardGuides.inputValue(), 'full');
    await window.getByRole('button', { name: 'Use default' }).click();
    await window.getByText('Took over the default settings.').waitFor();
    assert.equal(await cardGuides.inputValue(), 'corners');
    const down = window.getByLabel('Move the cards down');
    for (let attempt = 0; attempt < 20 && await down.inputValue() !== '52.5'; attempt++) await window.waitForTimeout(100);
    assert.equal(await down.inputValue(), '52.5', 'the moved cards suit the printer, so they come along');
    assert.equal(await window.getByLabel('Offset from the top edge').inputValue(), '8');

    await window.getByRole('button', { name: 'New order' }).click();
    await window.getByPlaceholder('Order name').fill('default deck');
    await window.getByRole('button', { name: 'Create order' }).click();
    await window.getByRole('heading', { name: 'default deck' }).waitFor();
    const { homePrint } = JSON.parse(await fs.readFile(path.join(root, 'config', 'orders', 'default deck.json'), 'utf-8'));
    assert.deepEqual([homePrint.cardGuides, homePrint.columns, homePrint.rows, homePrint.offsetY, homePrint.edgeTop, homePrint.edgeBottom, homePrint.copies], ['corners', 2, 2, 52.5, 8, 6, 1]);

    // The orders the later tests create start with the app's own settings.
    await fs.rm(path.join(root, 'config', 'print-default.json'));
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('an order moves to another shop and is copied back, and opens there each time', async () => {
    await window.getByRole('button', { name: /travel deck/ }).click();
    const dialog = window.locator('.transfer-dialog');

    await window.getByRole('button', { name: 'Order actions' }).click();
    await window.getByRole('button', { name: 'Move or copy' }).click();
    await dialog.getByRole('button', { name: 'Move to printerstudio.de' }).click();
    await dialog.waitFor({ state: 'detached' });
    await window.getByText('Print files for printerstudio.de').waitFor();
    await window.getByRole('heading', { name: 'travel deck' }).waitFor();

    await window.getByRole('button', { name: 'Order actions' }).click();
    await window.getByRole('button', { name: 'Move or copy' }).click();
    assert.equal(await dialog.getByLabel('Name of the copy').inputValue(), 'travel deck meinspiel.de');
    await dialog.getByLabel('Name of the copy').fill('eu deck');
    await dialog.getByText('An order with this name exists already for printerstudio.de.').waitFor();
    await dialog.getByLabel('Name of the copy').fill('travel copy');
    await dialog.getByRole('button', { name: 'Copy to meinspiel.de' }).click();
    await window.getByText('Print files for meinspiel.de').waitFor();
    await window.getByRole('heading', { name: 'travel copy' }).waitFor();
    assert.equal(await window.getByRole('button', { name: /travel deck/ }).count(), 0);

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('printerstudio.de');
    await window.getByRole('button', { name: /travel deck/ }).waitFor();
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('the print tab saves the order as an MPC Autofill XML that points to the processed images', async () => {
    const target = path.join(root, 'saved.xml');
    await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as typeof dialog.showSaveDialog;
    }, target);
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('printerstudio.de');
    await window.getByRole('button', { name: /xml deck/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();

    await window.getByText('Save the order as an MPC Autofill XML').click();
    await window.getByRole('button', { name: 'Save MPC Autofill XML' }).click();

    await window.getByText(`Saved as ${target}`).waitFor();
    const xml = await fs.readFile(target, 'utf-8');
    // The app may name the temp folder differently: /private/var for /var on macOS, a short 8.3 name on Windows.
    const front = path.join(root, 'orders', 'xml deck', 'cards', cardFaces(card('a', 2), DefaultOrder)!.front.file);
    assert.match(xml, /<quantity>2<\/quantity>/);
    const id = xml.match(/<card><id>([^<]+)<\/id><slots>0,1<\/slots>/)?.[1];
    assert.ok(id, xml);
    assert.equal(await fs.realpath(id), await fs.realpath(front));
    assert.ok(!xml.includes('<backs>'), 'every card has the card back');

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('an order exported with its images is imported under a free name at its shop, with the base images', async () => {
    const file = path.join(root, 'shared.zip');
    await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as typeof dialog.showSaveDialog;
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [filePath] })) as typeof dialog.showOpenDialog;
    }, file);
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('printerstudio.de');
    await window.getByRole('button', { name: /xml deck/ }).click();
    await window.getByRole('button', { name: 'Order actions' }).click();
    await window.getByRole('button', { name: 'Export', exact: true }).click();
    await window.getByRole('button', { name: 'Export with the images' }).click();
    await window.getByText(`Saved as ${file}`).waitFor();
    await window.locator('.transfer-dialog').getByRole('button', { name: 'Close' }).click();
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');

    await window.getByRole('button', { name: 'Import order' }).click();

    await window.getByText('Print files for printerstudio.de').waitFor();
    await window.getByRole('heading', { name: 'xml deck (1)' }).waitFor();
    const cards = await fs.readdir(path.join(root, 'orders', 'xml deck (1)', 'cards'), { withFileTypes: true });
    assert.deepEqual(cards.filter(entry => entry.isFile()).map(entry => entry.name).sort(), ['base-cardback-.jpg', 'base-custom-a.jpg', 'cache.json']);

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('the image cache of an order is cleared from the print tab, after asking', async () => {
    const cards = path.join(root, 'orders', 'xml deck (1)', 'cards');
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('printerstudio.de');
    await window.getByRole('button', { name: /xml deck \(1\)/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();
    const clear = async () => {
        await window.getByRole('button', { name: 'Order actions' }).click();
        await window.getByRole('button', { name: 'Clear image cache' }).click();
    };

    window.once('dialog', dialog => void dialog.dismiss());
    await clear();
    await fs.access(cards);

    window.once('dialog', dialog => void dialog.accept());
    await clear();
    for (let attempt = 0; attempt < 20 && await fs.access(cards).then(() => true, () => false); attempt++) await window.waitForTimeout(100);
    await fs.access(cards).then(() => assert.fail('the images are deleted'), () => undefined);

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('the cards tab tells of the blank slots of a pack and fills them with copies of the tokens', async () => {
    await window.getByRole('button', { name: /token deck/ }).click();
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.getByText('2 slots stay blank. Fill them with tokens:').waitFor();

    await window.getByRole('button', { name: 'Add a copy of Treasure' }).click();
    await window.getByText('1 slot stays blank. Fill it with tokens:').waitFor();

    await window.getByRole('button', { name: 'Find a token…' }).click();
    const finder = window.getByRole('dialog', { name: 'Tokens from Scryfall' });
    await finder.getByRole('searchbox', { name: 'Name of the token' }).waitFor();
    await finder.getByRole('button', { name: 'Close' }).click();
    await finder.waitFor({ state: 'detached' });

    await window.getByRole('button', { name: 'Add a copy of Treasure' }).click();
    await window.getByText('55 cards fill 1 pack of 55', { exact: false }).waitFor();
    assert.equal(await window.getByText(/stays? blank/).count(), 0);
    assert.equal(await window.getByRole('spinbutton', { name: 'Copies of Treasure' }).inputValue(), '3');
});

test('a card added in the app can be removed from the order, an imported card only switched off', async () => {
    await window.getByRole('button', { name: /added deck/ }).click();
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.getByRole('button', { name: 'List', exact: true }).click();
    const editor = window.locator('.card-editor');

    await window.locator('.card-row', { hasText: 'Card a' }).locator('.card-name').click();
    await editor.waitFor();
    assert.equal(await editor.getByRole('button', { name: 'Remove from the order' }).count(), 0);
    await window.keyboard.press('Escape');
    await editor.waitFor({ state: 'detached' });

    await window.locator('.card-row', { hasText: 'Clue' }).locator('.card-name').click();
    window.once('dialog', dialog => void dialog.accept());
    await editor.getByRole('button', { name: 'Remove from the order' }).click();
    await editor.waitFor({ state: 'detached' });
    assert.deepEqual(await window.locator('.card-row .card-name .name').allTextContents(), ['Card a']);

    // The editor of the removed card is closed for good, so another card opens it again.
    await window.locator('.card-row', { hasText: 'Card a' }).locator('.card-name').click();
    await editor.getByRole('heading', { name: 'Card a' }).waitFor();
    await window.keyboard.press('Escape');
    await editor.waitFor({ state: 'detached' });
});

test('a card is added from Scryfall to an order without cards and opens in the card editor with its printings', async () => {
    await app.evaluate(({ }, solRing) => {
        const real = globalThis.fetch;
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
            String(input).startsWith('https://api.scryfall.com/cards/search') ? Response.json({ data: [solRing], has_more: false }) : real(input, init)) as typeof fetch;
    }, { ...pricedPrinting('sol-ring', '1.00'), name: 'Sol Ring', oracle_id: 'oracle-sol-ring' });
    await window.getByRole('button', { name: 'New order' }).click();
    await window.getByPlaceholder('Order name').fill('singles');
    await window.getByRole('button', { name: 'Create order' }).click();
    await window.getByRole('heading', { name: 'singles' }).waitFor();
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.getByRole('button', { name: 'Add a card…' }).click();

    const finder = window.getByRole('dialog', { name: 'Cards from Scryfall' });
    await finder.getByRole('searchbox', { name: 'Name of the card' }).fill('sol ring');
    await finder.getByRole('button', { name: 'Search' }).click();
    await finder.getByRole('button', { name: 'Sol Ring' }).click();

    const editor = window.locator('.card-editor');
    await editor.getByRole('heading', { name: 'Sol Ring' }).waitFor();
    assert.equal(await editor.getByRole('button', { name: 'Printings', exact: true }).getAttribute('aria-pressed'), 'true');
    await editor.locator('.candidates .printing').first().waitFor();
    assert.ok(await editor.getByRole('button', { name: 'MPC Autofill', exact: true }).isEnabled());
    assert.equal(await window.getByRole('dialog', { name: 'Cards from Scryfall' }).count(), 0);
    await editor.getByRole('button', { name: 'Close' }).click();

    await window.getByRole('button', { name: 'List', exact: true }).click();
    await window.locator('.card-row', { hasText: 'Sol Ring' }).getByText('Added here').waitFor();
});

test('a Magic order switches its cards to their printings in another language, and the card editor shows printings of any language', async () => {
    await app.evaluate(({ }, german) => {
        const real = globalThis.fetch;
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = decodeURIComponent(String(input));
            if (url === 'https://api.scryfall.com/cards/tst/1/de') return Response.json(german);
            if (url.startsWith('https://api.scryfall.com/cards/search') && url.includes('lang:de')) return Response.json({ data: [german], has_more: false });
            return real(input, init);
        }) as typeof fetch;
    }, { ...pricedPrinting('sol-ring-de', '2.00'), name: 'Sol Ring', oracle_id: 'oracle-sol-ring', lang: 'de', image_status: 'lowres' });
    await window.getByRole('button', { name: /^singles/ }).click();
    await window.getByRole('tab', { name: 'Setup' }).click();
    await window.getByRole('tab', { name: 'Settings' }).click();

    const language = window.getByLabel('Card language');
    await language.selectOption({ label: 'German' });
    for (let attempt = 0; attempt < 50 && await language.isDisabled(); attempt++) await window.waitForTimeout(100);
    assert.equal(await language.inputValue(), 'de');

    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.locator('.card-row', { hasText: 'Sol Ring' }).locator('.card-name').click();
    const editor = window.locator('.card-editor');
    const current = editor.locator('.printing.current');
    await current.getByText('TST #1, German').waitFor();
    await current.getByText('Low-res scan').waitFor();
    assert.equal(await editor.getByLabel('Language').inputValue(), 'de', 'the printings come in the language of the card');
    await editor.getByLabel('Language').selectOption({ label: 'English' });
    await editor.locator('.printing:not(.current)').first().waitFor();
    await editor.getByRole('button', { name: 'Close' }).click();
});

test('the MPC Autofill images of a card are searched, filtered by source, tag and resolution, and sorted, with NSFW images on request or only them', async () => {
    const images = [
        { identifier: 'mpc-1', name: 'Card a (Borderless)', extension: 'png', sourceName: 'Chilli', dpi: 600, tags: ['Borderless'] },
        { identifier: 'mpc-2', name: 'Card a', extension: 'png', sourceName: 'Erik', dpi: 1200, tags: [] },
        { identifier: 'mpc-3', name: 'Card a [Foil]', extension: 'png', sourceName: 'Chilli', dpi: 300, tags: ['Full Art'] },
        { identifier: 'mpc-4', name: 'Card a (Pinup)', extension: 'png', sourceName: 'Erik', dpi: 800, tags: ['NSFW'] }
    ];
    // The previews cannot be compared, so all images count as not recognised.
    await app.evaluate(({ }, { images, printing }) => {
        const real = globalThis.fetch;
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = String(input);
            if (url === 'https://mpcfill.com/2/sources/') return Response.json({ results: { 1: { pk: 1 } } });
            if (url === 'https://mpcfill.com/2/tags/') return Response.json({ tags: [] });
            if (url === 'https://mpcfill.com/2/editorSearch/') return Response.json({ results: { 'card a': { CARD: images.map(image => image.identifier) } } });
            if (url === 'https://mpcfill.com/2/cards/') return Response.json({ results: Object.fromEntries(images.map(image => [image.identifier, image])) });
            if (url.startsWith('https://img.mpcautofill.com/')) return new Response(null, { status: 404 });
            if (url.startsWith('https://api.scryfall.com/cards/search')) return Response.json({ data: [printing], has_more: false });
            return real(input, init);
        }) as typeof fetch;
    }, { images, printing: pricedPrinting('a', '2.00') });
    await window.route('https://img.mpcautofill.com/**', route => route.fulfill({ contentType: 'image/png', body: Buffer.from(PIXEL.split(',')[1]!, 'base64') }));
    await window.getByRole('button', { name: /^test/ }).click();
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.getByRole('button', { name: 'List', exact: true }).click();
    await window.locator('.card-row', { hasText: 'Card a' }).locator('.card-name').click();
    const editor = window.locator('.card-editor');
    await editor.getByRole('button', { name: 'MPC Autofill', exact: true }).click();
    await editor.getByText('3 of 4 images shown.').waitFor();
    await editor.locator('summary', { hasText: 'Not recognised' }).click();
    const shown = () => editor.locator('details:not(.chip-filter) .printing').evaluateAll(tiles => tiles.map(tile => tile.getAttribute('title')));
    assert.deepEqual(await shown(), ['Card a (Borderless)', 'Card a', 'Card a [Foil]']);

    const nsfw = editor.getByLabel('Show NSFW images');
    await editor.locator('summary', { hasText: 'Tags' }).click();
    assert.equal(await editor.getByRole('group', { name: 'Tags' }).getByRole('button', { name: /^NSFW/ }).count(), 0);
    await nsfw.check();
    await editor.getByRole('group', { name: 'Tags' }).getByRole('button', { name: 'NSFW (1)' }).click();
    assert.deepEqual(await shown(), ['Card a (Pinup)']);
    await editor.getByRole('group', { name: 'Tags' }).getByRole('button', { name: 'NSFW (1)' }).click();
    await editor.getByText('4 of 4 images shown.').waitFor();
    await nsfw.uncheck();
    await editor.getByText('3 of 4 images shown.').waitFor();
    await editor.getByLabel('Only NSFW images').check();
    assert.ok(await nsfw.isChecked(), 'only NSFW images shows them');
    assert.deepEqual(await shown(), ['Card a (Pinup)']);
    assert.equal(await editor.getByRole('group', { name: 'Tags' }).getByRole('button', { name: /^Full Art/ }).count(), 0);
    await nsfw.uncheck();
    assert.ok(!await editor.getByLabel('Only NSFW images').isChecked());
    await editor.getByText('3 of 4 images shown.').waitFor();

    const search = editor.getByPlaceholder('Name, source or tag');
    await search.fill('erik');
    await editor.getByText('1 of 4 images shown.').waitFor();
    await search.fill('card borderless');
    assert.deepEqual(await shown(), ['Card a (Borderless)']);
    await search.fill('');

    await editor.locator('summary', { hasText: 'Sources' }).click();
    await editor.getByRole('group', { name: 'Sources' }).getByRole('button', { name: 'Chilli (2)' }).click();
    await editor.getByText('2 of 4 images shown.').waitFor();
    await editor.getByRole('group', { name: 'Tags' }).getByRole('button', { name: 'Full Art (1)' }).click();
    assert.deepEqual(await shown(), ['Card a [Foil]']);
    await editor.getByRole('group', { name: 'Tags' }).getByRole('button', { name: 'Full Art (1)' }).click();
    await editor.getByRole('group', { name: 'Sources' }).getByRole('button', { name: 'Chilli (2)' }).click();

    await editor.getByRole('combobox', { name: /^Resolution/ }).selectOption({ label: '600 dpi or more' });
    await editor.getByText('2 of 4 images shown.').waitFor();
    await editor.getByRole('combobox', { name: /^Sort/ }).selectOption({ label: 'Highest resolution first' });
    assert.deepEqual(await shown(), ['Card a', 'Card a (Borderless)']);

    await editor.getByRole('combobox', { name: /^Resolution/ }).selectOption({ label: 'Any' });
    await editor.getByRole('combobox', { name: /^Sort/ }).selectOption({ label: 'As MPC Autofill ranks them' });
    await editor.getByRole('button', { name: 'Close' }).click();
    await window.unroute('https://img.mpcautofill.com/**');
});

test('one click fills all blank slots of the pack with copies of the tokens', async () => {
    await window.getByRole('button', { name: /fill deck/ }).click();
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.getByRole('button', { name: 'List', exact: true }).click();
    await window.getByText('3 slots stay blank.', { exact: false }).waitFor();

    await window.getByRole('button', { name: 'Fill all blank slots' }).click();
    await window.getByText('55 cards fill 1 pack of 55', { exact: false }).waitFor();
    assert.equal(await window.getByRole('spinbutton', { name: 'Copies of Treasure' }).inputValue(), '3');
    assert.equal(await window.getByRole('spinbutton', { name: 'Copies of Clue' }).inputValue(), '2');
});

test('the cards tab shows only the cards of one kind, together with the name search', async () => {
    await window.getByRole('button', { name: /filter deck/ }).click();
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.getByRole('button', { name: 'List', exact: true }).click();
    const names = () => window.locator('.card-row .card-name .name').allTextContents();
    const search = window.getByPlaceholder('Find a card by name');

    await window.getByRole('button', { name: 'Switched off (1)' }).click();
    assert.deepEqual(await names(), ['Off card']);
    assert.ok(await window.getByRole('button', { name: 'Move Off card' }).isDisabled());

    await window.getByRole('button', { name: 'Low-res (1)' }).click();
    assert.deepEqual(await names(), ['Card c']);
    await search.fill('Card a');
    assert.deepEqual(await names(), []);

    await window.getByRole('button', { name: /^All/ }).click();
    assert.deepEqual(await names(), ['Card a']);
    await search.fill('');
    assert.deepEqual(await names(), ['Card a', 'Treasure', 'Off card', 'Card c']);
    assert.ok(await window.getByRole('button', { name: 'Move Card a' }).isEnabled());
});

// A card as Scryfall returns it, with what the deck builder needs beyond the printing.
function deckCard(id: string, name: string, extra: Record<string, unknown> = {}) {
    return {
        ...pricedPrinting(id, '1.00'), name, collector_number: id, type_line: 'Creature — Goblin', cmc: 1, mana_cost: '{R}', colors: ['R'], color_identity: ['R'],
        legalities: { modern: 'legal', commander: 'legal' }, ...extra
    };
}

// Krenko makes Goblin tokens, which Scryfall finds by their id, a UUID.
const GOBLIN_TOKEN = '00000000-0000-4000-8000-00000000600b';

async function mockScryfallDecks() {
    const cards = [
        deckCard('7', 'Goblin Guide'),
        deckCard('52', 'Krenko, Mob Boss', { type_line: 'Legendary Creature — Goblin Warrior', cmc: 4, mana_cost: '{2}{R}{R}', all_parts: [{ id: GOBLIN_TOKEN, component: 'token', name: 'Goblin' }] }),
        { ...deckCard('60b', 'Goblin', { type_line: 'Token Creature — Goblin', layout: 'token', cmc: 0, mana_cost: '' }), id: GOBLIN_TOKEN },
        deckCard('263', 'Sol Ring', { type_line: 'Artifact', cmc: 1, mana_cost: '{1}', colors: [], color_identity: [], legalities: { modern: 'not_legal', commander: 'legal' } })
    ];
    await app.evaluate(({ }, cards) => {
        const real = globalThis.fetch;
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = String(input);
            if (url.startsWith('https://api.scryfall.com/cards/search')) return Response.json({ data: [cards[0]], total_cards: 1, has_more: false });
            if (url.startsWith('https://api.scryfall.com/cards/named?fuzzy=')) return Response.json({ object: 'error' }, { status: 404 });
            if (url !== 'https://api.scryfall.com/cards/collection') return real(input, init);
            const identifiers = (JSON.parse(String(init!.body)) as { identifiers: { id?: string, name?: string, collector_number?: string }[] }).identifiers;
            return Response.json({
                data: identifiers.flatMap(identifier => cards.filter(card => card.id === identifier.id || card.collector_number === identifier.collector_number
                    || card.name.toLowerCase() === identifier.name?.toLowerCase())),
                not_found: []
            });
        }) as typeof fetch;
    }, cards);
}

test('a Magic order builds its deck from a Scryfall search and a pasted list, checks it against its format, and has its cards on the Cards tab', async () => {
    await mockScryfallDecks();
    await window.getByRole('button', { name: 'New order' }).click();
    await window.getByPlaceholder('Order name').fill('built');
    await window.getByRole('group', { name: 'Deck' }).getByRole('button', { name: 'Build it here' }).click();
    assert.equal(await window.getByLabel('Card language').count(), 0, 'the printings are picked in the deck');
    await window.getByRole('button', { name: 'Create order' }).click();
    await window.getByRole('heading', { name: 'built' }).waitFor();
    await window.getByLabel('Name of the deck').fill('Goblins');

    await window.getByLabel('Add a card', { exact: true }).fill('t:goblin');
    await window.getByRole('button', { name: 'Search', exact: true }).click();
    const found = window.getByRole('button', { name: 'Add Goblin Guide' });
    await found.click();
    await found.click();
    await window.getByRole('region', { name: 'Search results' }).getByRole('button', { name: 'Close' }).click();
    const copies = window.getByRole('spinbutton', { name: 'Copies of Goblin Guide' });
    assert.equal(await copies.inputValue(), '2');
    await copies.fill('5');
    await window.getByRole('region', { name: 'Creatures' }).getByRole('button', { name: 'Goblin Guide', exact: true }).waitFor();
    assert.equal(await window.locator('.curve-bar').nth(1).locator('span').first().textContent(), '5');

    await window.getByLabel('Format').selectOption({ label: 'Modern' });
    await window.getByText('Modern allows 4 copies of Goblin Guide, the deck has 5.').waitFor();
    await window.getByText('Modern decks have at least 60 cards in the main board, this one has 5.').waitFor();

    await window.getByRole('button', { name: 'Paste a list…' }).click();
    const paste = window.getByRole('dialog', { name: 'Paste a list into Goblins' });
    await paste.getByLabel('Deck list').fill('Sideboard\n2 Sol Ring (TST) 263\n1 Nonsense\n\nMaybeboard\n1 Krenko, Mob Boss');
    await paste.getByRole('button', { name: 'Add the cards' }).click();
    await paste.getByText('Scryfall does not know Nonsense.').waitFor();
    await paste.getByText('Left out the card of the maybeboard.').waitFor();
    await paste.getByRole('button', { name: 'Close' }).click();
    assert.equal(await window.getByRole('region', { name: 'Sideboard' }).getByRole('spinbutton', { name: 'Copies of Sol Ring' }).inputValue(), '2');
    await window.getByText('Sol Ring is not legal in Modern.').waitFor();
    await window.locator('.deck-banner').getByText('3 problems').waitFor();

    // A card's menu moves it to another board; tokens are no part of the deck the format checks.
    await window.getByRole('button', { name: 'More for Sol Ring' }).click();
    await window.getByRole('button', { name: 'Move to Tokens' }).click();
    await window.getByRole('region', { name: 'Tokens' }).getByRole('button', { name: 'Sol Ring', exact: true }).waitFor();
    await window.locator('.deck-banner').getByText('2 problems').waitFor();
    await window.getByRole('button', { name: 'Sol Ring', exact: true }).click();
    await window.getByRole('button', { name: 'Move to Sideboard' }).click();
    await window.getByRole('region', { name: 'Sideboard' }).getByRole('button', { name: 'Sol Ring', exact: true }).waitFor();

    await window.getByRole('button', { name: 'Stacks' }).click();
    await window.locator('.stack-card').getByRole('button', { name: '5 Goblin Guide' }).waitFor();
    assert.equal(await window.locator('.stack-card').count(), 2);
    await window.getByRole('button', { name: 'Text' }).click();

    // The deck's cards are the order's own: what changes on the Cards tab changes in the deck.
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.getByRole('button', { name: 'List', exact: true }).click();
    await window.locator('.card-row', { hasText: 'Sol Ring' }).getByText('Sideboard').waitFor();
    await window.getByRole('spinbutton', { name: 'Copies of Goblin Guide' }).fill('4');
    await window.getByRole('tab', { name: 'Setup' }).click();
    assert.equal(await window.getByRole('spinbutton', { name: 'Copies of Goblin Guide' }).inputValue(), '4');

    let saved: Order | undefined;
    for (let attempt = 0; attempt < 50 && saved?.cards.find(card => card.name === 'Goblin Guide')?.quantity !== 4; attempt++) {
        await window.waitForTimeout(100);
        saved = JSON.parse(await fs.readFile(path.join(root, 'config', 'orders', 'built.json'), 'utf-8')) as Order;
    }
    assert.deepEqual(saved?.decks.map(deck => [deck.url.split(':')[0], deck.name, deck.format]), [['built', 'Goblins', 'modern']]);
    assert.ok(saved?.cards.every(card => card.deck === saved.decks[0]!.url && card.facts?.legalities));
});

test('a pasted list makes the deck of a new Magic order, which is removed again with its cards', async () => {
    await window.getByRole('button', { name: 'New order' }).click();
    await window.getByPlaceholder('Order name').fill('pasted');
    await window.getByRole('group', { name: 'Deck' }).getByRole('button', { name: 'Paste a list' }).click();
    await window.getByRole('button', { name: 'Create order' }).click();
    const paste = window.getByRole('dialog', { name: 'Paste a list into pasted' });
    await paste.getByLabel('Deck list').fill('Commander\n1 Krenko, Mob Boss (TST) 52\n\nDeck\n3 Goblin Guide');
    await paste.getByRole('button', { name: 'Add the cards' }).click();
    await paste.waitFor({ state: 'detached' });
    await window.getByRole('region', { name: 'Commander' }).getByRole('button', { name: 'Krenko, Mob Boss', exact: true }).waitFor();
    assert.equal(await window.getByRole('spinbutton', { name: 'Copies of Goblin Guide' }).inputValue(), '3');

    // The tokens the cards make come along, as on Moxfield, and go with the last card that makes them.
    await window.getByRole('region', { name: 'Tokens' }).getByRole('button', { name: 'Goblin', exact: true }).waitFor();
    assert.equal(await window.getByRole('spinbutton', { name: 'Copies of Goblin', exact: true }).inputValue(), '1');
    await window.getByRole('button', { name: 'More for Krenko, Mob Boss' }).click();
    await window.getByRole('button', { name: 'Remove from the deck' }).click();
    await window.getByRole('region', { name: 'Tokens' }).waitFor({ state: 'detached' });

    // The list is asked for once, not again when the Setup tab opens again.
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.getByRole('tab', { name: 'Setup' }).click();
    assert.equal(await window.getByRole('dialog').count(), 0);

    window.once('dialog', dialog => void dialog.accept());
    await window.getByRole('button', { name: 'Remove the deck' }).click();
    await window.getByRole('button', { name: 'Build a deck here' }).waitFor();
    await window.getByRole('button', { name: /^pasted/ }).getByText('not imported').waitFor();
});

test('Yu-Gi-Oh orders print at home only, from a pasted deck list, at 59 × 86 mm', async () => {
    const target = path.join(root, 'kuriboh.pdf');
    const passcodes = Buffer.alloc(8);
    passcodes.writeUInt32LE(40640057, 0);
    passcodes.writeUInt32LE(40640057, 4);
    await app.evaluate(({ dialog, shell }, { filePath, kuriboh }) => {
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as typeof dialog.showSaveDialog;
        shell.openPath = (async () => '') as typeof shell.openPath;
        const real = globalThis.fetch;
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
            String(input).startsWith('https://db.ygoprodeck.com/') ? Response.json({ data: [kuriboh] }) : real(input, init)) as typeof fetch;
    }, { filePath: target, kuriboh: { id: 40640057, name: 'Kuriboh', type: 'Effect Monster', card_images: [{ id: 40640057, image_url: KURIBOH_IMAGE }] } });
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('Home printer');

    await window.getByRole('button', { name: 'New order' }).click();
    await window.getByRole('button', { name: /^Yu-Gi-Oh/ }).click();
    await window.getByPlaceholder('Order name').fill('kaiba');
    await window.getByRole('button', { name: 'Create order' }).click();
    await window.getByRole('heading', { name: 'Deck lists' }).waitFor();
    assert.equal(await window.getByRole('heading', { name: 'Card back' }).count(), 0);
    await window.getByLabel('New deck list').fill(`ydke://${passcodes.toString('base64')}!!!`);
    assert.deepEqual(await window.locator('.new-deck .boards label').allInnerTexts(), ['Main deck', 'Extra deck', 'Side deck']);
    await window.getByRole('button', { name: 'Add and import' }).click();
    await window.locator('.deck').getByText('2 cards').waitFor();
    await window.getByRole('button', { name: 'Next: Cards' }).click();
    await window.getByText('Kuriboh').first().waitFor();
    assert.equal(await window.getByRole('button', { name: 'Use the sharpest MPC Autofill images' }).count(), 0);

    await window.getByRole('button', { name: /ygo deck/ }).click();
    await window.getByRole('button', { name: 'Order actions' }).click();
    assert.equal(await window.getByRole('button', { name: 'Move or copy' }).count(), 0);
    await window.keyboard.press('Escape');
    await window.getByRole('tab', { name: 'Print' }).click();
    await window.getByText(/come out at 59 × 86 mm/).waitFor();
    await window.getByRole('button', { name: 'Process images', exact: true }).click();
    await window.getByText('All images are ready').waitFor({ timeout: 60000 });
    await window.getByRole('button', { name: 'Save PDF' }).click();
    await window.getByText(`Saved as ${target}`).waitFor();
    assert.equal((await PDFDocument.load(await fs.readFile(target))).getPageCount(), 1);
    const slot = await window.locator('.home-slot').first().boundingBox();
    assert.ok(Math.abs(slot!.width / slot!.height - 59 / 86) < 0.01, `a slot is ${slot!.width} × ${slot!.height}`);

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('other cards print at home from own images in a size of their own, with the marks and cut file of a Silhouette cutter', async () => {
    const images = ['tarot one.png', 'tarot two.png'].map(name => path.join(root, name));
    for (const image of images) await fs.writeFile(image, Buffer.from(PIXEL.split(',')[1]!, 'base64'));
    const cutFile = path.join(root, 'tarot cut.dxf');
    await app.evaluate(({ dialog }, { images, cutFile }) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: images })) as typeof dialog.showOpenDialog;
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath: cutFile })) as typeof dialog.showSaveDialog;
    }, { images, cutFile });
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('Home printer');

    await window.getByRole('button', { name: 'New order' }).click();
    await window.getByRole('button', { name: /^Other cards/ }).click();
    await window.getByPlaceholder('Order name').fill('tarot');
    await window.getByLabel('Size', { exact: true }).selectOption({ label: 'Standard tarot, 69.8 × 120.7 mm' });
    await window.getByRole('button', { name: 'Create order' }).click();
    await window.getByRole('heading', { name: 'tarot' }).waitFor();
    assert.equal(await window.getByLabel('Size', { exact: true }).inputValue(), 'Standard tarot');
    await window.getByRole('tab', { name: 'Cards' }).click();
    await window.getByRole('button', { name: 'Add images…' }).click();
    await window.getByText('tarot two').first().waitFor();

    await window.getByRole('tab', { name: 'Print' }).click();
    await window.getByText(/come out at 69\.8 × 120\.7 mm/).waitFor();
    assert.equal(await window.getByLabel('Cards per page').inputValue(), '2x2');
    await window.getByLabel('Cutter').selectOption({ label: 'Silhouette Cameo or Portrait, print and cut' });
    await window.locator('.home-guides rect').nth(4).waitFor({ state: 'attached' });
    assert.equal(await window.getByLabel('Move the cards down').count(), 0);
    await window.getByRole('button', { name: 'Save cut file' }).click();
    await window.getByText(`Saved the cut file as ${cutFile}`).waitFor();
    assert.match(await fs.readFile(cutFile, 'utf-8'), /\nARC\n/);
});

test('Lorcana orders take a pasted deck list, with the cards from Lorcast', async () => {
    await app.evaluate(({ }, elsa) => {
        const real = globalThis.fetch;
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
            String(input).startsWith('https://api.lorcast.com/') ? Response.json({ results: [elsa] }) : real(input, init)) as typeof fetch;
    }, { id: 'crd_elsa', name: 'Elsa', version: 'Snow Queen', collector_number: '41', set: { code: '1', name: 'The First Chapter' },
        image_uris: { digital: { large: 'https://cards.lorcast.io/card/digital/large/crd_a6f3c215973844fc8ae5cbc2a4ea388f.avif' } } });

    await window.getByRole('button', { name: 'New order' }).click();
    await window.getByRole('button', { name: /^Lorcana/ }).click();
    await window.getByPlaceholder('Order name').fill('ink');
    await window.getByRole('button', { name: 'Create order' }).click();
    await window.getByLabel('New deck list').fill('4 Elsa - Snow Queen');
    await window.getByRole('button', { name: 'Add and import' }).click();
    await window.locator('.deck').getByText('4 cards').waitFor();
    await window.getByRole('button', { name: 'Next: Cards' }).click();
    await window.getByText('Elsa - Snow Queen').first().waitFor();

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('Sorcery orders take a deck link with the avatar and the ticked boards, the images from the image folder of sorcerytcg.com', async () => {
    // Like the images of the folder: transparent rounded corners.
    const image = await sharp({ create: { width: 380, height: 531, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: Buffer.from('<svg width="380" height="531"><rect width="380" height="531" rx="18" fill="#b5643a"/></svg>') }]).png().toBuffer();
    const entry = (id: string, board: string, quantity: number, name: string, slug: string) => ({ id, board, quantity, card: { name }, printing: { slug } });
    const decklist = [entry('e1', 'Avatar', 1, 'Pathfinder', '001-pathfinder-b-s'), entry('e2', 'Main', 3, 'Arid Desert', '002-arid_desert-b-s'),
        entry('e3', 'Collection', 1, 'Detonate', '006-detonate-b-s'), entry('e4', 'Maybeboard', 2, 'Namira Cheetah', '008-namira_cheetah-pd-s')];
    const slugs = ['001-pathfinder-b-s', '002-arid_desert-b-s', '001-arid_desert-b-s', '006-detonate-b-s', '008-namira_cheetah-pd-s'];
    const folder = slugs.map(slug => `<div class="flip-entry" id="entry-${slug}"><div class="flip-entry-title">${slug}.png</div></div>`).join('');
    const catalog = [{ name: 'Arid Desert', printings: ['002-arid_desert-b-s', '001-arid_desert-b-s'].map(slug => ({ slug, meta: { finish: 'Standard' } })) }];
    await app.evaluate(({ }, { png, decklist, folder, catalog }) => {
        const real = globalThis.fetch;
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = String(input);
            if (url.startsWith('https://sorcerytcg.com/api/trpc/deck.get')) return Response.json({ result: { data: { json: { name: 'PR Nightmare', decklist } } } });
            if (url.startsWith('https://drive.google.com/embeddedfolderview')) return new Response(folder);
            if (url === 'https://api.sorcerytcg.com/api/cards') return Response.json(catalog);
            if (url.startsWith('https://drive.google.com/uc?export=download&id=0')) return new Response(Buffer.from(png, 'base64'), { headers: { 'content-type': 'image/png' } });
            return real(input, init);
        }) as typeof fetch;
    }, { png: image.toString('base64'), decklist, folder, catalog });
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('Home printer');

    await window.getByRole('button', { name: 'New order' }).click();
    await window.getByRole('button', { name: /^Sorcery/ }).click();
    await window.getByPlaceholder('Order name').fill('realm');
    await window.getByRole('button', { name: 'Create order' }).click();
    await window.getByRole('heading', { name: 'Decks' }).waitFor();
    await window.getByPlaceholder('https://sorcerytcg.com/decks/…').fill('https://curiosa.io/decks/cmk48tpsx1q270afmnko5eaew');
    assert.deepEqual(await window.locator('.new-deck .boards label').allInnerTexts(), ['Spellbook and atlas', 'Collection', 'Maybeboard']);
    assert.deepEqual(await Promise.all((await window.locator('.new-deck .boards input').all()).map(box => box.isChecked())), [true, true, false]);
    await window.getByRole('button', { name: 'Add and import' }).click();
    await window.locator('.deck').getByText('5 cards').waitFor();
    await window.locator('.deck').getByText('PR Nightmare').waitFor();

    await window.getByRole('button', { name: 'Next: Cards' }).click();
    await window.getByRole('button', { name: 'List', exact: true }).click();
    await window.locator('.card-row', { hasText: 'Pathfinder' }).getByText('Avatar').waitFor();
    await window.locator('.card-row', { hasText: 'Detonate' }).getByText('Collection').waitFor();
    assert.equal(await window.getByText('Namira Cheetah').count(), 0);
    await window.locator('.card-row', { hasText: 'Arid Desert' }).locator('.card-name').click();
    const editor = window.locator('.card-editor');
    await editor.getByRole('heading', { name: 'Arid Desert' }).waitFor();
    await editor.locator('.printing', { hasText: '001-arid_desert-b-s' }).waitFor();
    assert.equal(await editor.locator('.printing').count(), 2);
    await window.keyboard.press('Escape');
    await editor.waitFor({ state: 'detached' });

    await window.getByRole('tab', { name: 'Print' }).click();
    await window.getByRole('button', { name: 'Process images', exact: true }).click();
    await window.getByText('All images are ready').waitFor({ timeout: 60000 });

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('a new order gets its card game and language in its dialog, and a cancelled one leaves nothing behind', async () => {
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('Home printer');
    const dialog = window.getByRole('dialog', { name: 'New order' });

    await window.getByRole('button', { name: 'New order' }).click();
    await dialog.getByPlaceholder('Order name').fill('never');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await window.getByRole('button', { name: /^never/ }).count(), 0);

    await window.getByRole('button', { name: 'New order' }).click();
    assert.equal(await dialog.getByPlaceholder('Order name').inputValue(), '');
    await dialog.getByPlaceholder('Order name').fill('ink');
    await dialog.getByText('An order with this name exists already.').waitFor();
    assert.ok(await dialog.getByRole('button', { name: 'Create order' }).isDisabled());
    await dialog.getByPlaceholder('Order name').fill('pika');
    await dialog.getByRole('button', { name: /^Pokémon/ }).click();
    await dialog.getByLabel('Card language').selectOption({ label: 'German' });
    await dialog.getByRole('button', { name: 'Create order' }).click();
    await dialog.waitFor({ state: 'detached' });
    await window.getByRole('heading', { name: 'pika' }).waitFor();
    await window.getByRole('tab', { name: 'Settings' }).click();
    assert.equal(await window.getByLabel('Card language').inputValue(), 'de');

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await window.getByRole('button', { name: /^test/ }).waitFor();
});

test('meinspiel.de gets the card images in one step that asks first, and nothing starts when the answer is no', async () => {
    await window.getByRole('button', { name: /one click deck/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();
    assert.equal(await window.getByRole('heading', { name: 'Build the PDFs' }).count(), 0);

    let asked = '';
    window.once('dialog', dialog => {
        asked = dialog.message();
        void dialog.dismiss();
    });
    await window.getByRole('button', { name: 'Process images and upload' }).click();
    assert.match(asked, /^Upload the card images to meinspiel\.de\?/);

    assert.deepEqual(await window.evaluate(() => (window as unknown as { api: { listTasks(): Promise<unknown[]> } }).api.listTasks()), []);
    await window.getByRole('button', { name: 'Process images and upload' }).waitFor();
});

test('keyboard shortcuts switch the tabs, find a card and start a new order, but not behind a dialog', async () => {
    const selectedTab = window.locator('[role="tab"][aria-selected="true"]');
    await window.getByRole('button', { name: /^test/ }).click();
    await window.keyboard.press('ControlOrMeta+1');
    await selectedTab.filter({ hasText: 'Setup' }).waitFor();
    await window.keyboard.press('ControlOrMeta+3');
    await selectedTab.filter({ hasText: 'Print' }).waitFor();
    await window.keyboard.press('ControlOrMeta+F');
    await selectedTab.filter({ hasText: 'Cards' }).waitFor();
    await window.locator('input[placeholder="Find a card by name"]:focus').waitFor();

    await window.getByRole('button', { name: 'List', exact: true }).click();
    await window.locator('.card-row .card-name').first().click();
    await window.locator('.card-editor').waitFor();
    await window.keyboard.press('ControlOrMeta+3');
    assert.equal(await selectedTab.textContent(), 'Cards');
    await window.keyboard.press('Escape');
    await window.locator('.card-editor').waitFor({ state: 'detached' });

    await window.keyboard.press('ControlOrMeta+N');
    await window.locator('input[placeholder="Order name"]:focus').waitFor();
    await window.getByRole('dialog', { name: 'New order' }).getByRole('button', { name: 'Cancel' }).click();
    await window.getByRole('dialog', { name: 'New order' }).waitFor({ state: 'detached' });
});

test('a task that ends while the app is in the background shows a notification', async () => {
    await app.evaluate(({ BrowserWindow }) => {
        (globalThis as unknown as { shownNotifications: unknown[] }).shownNotifications.length = 0;
        BrowserWindow.getAllWindows()[0]!.isFocused = () => false;
    });
    await window.getByRole('button', { name: /one click deck/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();

    await window.getByRole('button', { name: 'Process images', exact: true }).click();
    const shown = () => app.evaluate(() => (globalThis as unknown as { shownNotifications: unknown[] }).shownNotifications);
    for (let attempt = 0; attempt < 60 && (await shown()).length === 0; attempt++) await window.waitForTimeout(500);
    assert.deepEqual(await shown(), [{ title: 'Processing the images of one click deck', body: 'Done.' }]);
    await window.getByRole('button', { name: 'Upload', exact: true }).waitFor();

    await app.evaluate(({ BrowserWindow }) => void delete (BrowserWindow.getAllWindows()[0] as { isFocused?: unknown }).isFocused);
});

test('an order is renamed, and the name of another order is refused', async () => {
    await window.getByRole('button', { name: /rename deck/ }).click();
    await window.getByRole('button', { name: 'Order actions' }).click();
    await window.getByRole('button', { name: 'Rename', exact: true }).click();
    const name = window.getByRole('textbox', { name: 'New name of the order' });
    await name.fill('test');
    await window.getByText('An order with this name exists already.').waitFor();
    assert.ok(await window.getByRole('button', { name: 'Rename', exact: true }).isDisabled());

    await name.fill('renamed deck');
    await window.getByRole('button', { name: 'Rename', exact: true }).click();
    await window.getByRole('heading', { name: 'renamed deck' }).waitFor();
    await window.getByRole('button', { name: /renamed deck/ }).waitFor();
    assert.equal(await window.getByRole('button', { name: /rename deck/ }).count(), 0);
    await fs.access(path.join(root, 'config', 'orders', 'renamed deck.json'));
});

test('the print tab goes on with the next pack after an upload that stopped, or uploads all again', async () => {
    await window.getByRole('button', { name: /resume deck/ }).click();
    await window.getByRole('tab', { name: 'Print' }).click();

    await window.getByRole('button', { name: 'Continue with pack 2' }).waitFor();
    await window.getByRole('button', { name: 'Upload all again' }).waitFor();
    await window.getByRole('link', { name: 'resume deck - Deck 1/2' }).waitFor();
});

test('the guide leads through a first order and highlights the control of each step, until it is finished', async () => {
    const guide = window.locator('.guide');
    const outline = (target: string) => window.locator(`[data-guide="${target}"]`).first().evaluate(element => element.ownerDocument.defaultView!.getComputedStyle(element).outlineStyle);
    // The orders of the tests were there on the first start, so the guide starts off.
    assert.equal(await guide.count(), 0);
    await window.getByRole('button', { name: 'Show the guide' }).click();
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    await chooseShop('meinspiel.de');
    await guide.getByText('Step 1 of 4').waitFor();
    assert.equal(await outline('create'), 'solid');

    await window.getByRole('button', { name: 'New order' }).click();
    await guide.getByText(/^Give it a name/).waitFor();
    await window.getByPlaceholder('Order name').fill('first steps');
    await window.getByRole('group', { name: 'Deck' }).getByRole('button', { name: 'Build it here' }).click();
    await window.getByRole('button', { name: 'Create order' }).click();
    await guide.getByText('Step 2 of 4').waitFor();
    await guide.getByText(/^Search Scryfall for the cards of the deck/).waitFor();
    // A deck built in the order stays at its step until you go on to the cards.
    await window.getByLabel('Add a card', { exact: true }).fill('t:goblin');
    await window.getByRole('button', { name: 'Search', exact: true }).click();
    await window.getByRole('button', { name: 'Add Goblin Guide' }).click();
    await window.keyboard.press('Escape');
    await guide.getByText(/^Add the rest of the cards/).waitFor();
    await guide.getByText('Step 2 of 4').waitFor();
    assert.equal(await outline('next'), 'solid');
    window.once('dialog', dialog => void dialog.accept());
    await window.getByRole('button', { name: 'Remove the deck' }).click();
    await window.getByRole('button', { name: 'Build a deck here' }).click();
    assert.equal(await outline('deck'), 'solid');
    assert.equal(await outline('create'), 'none');
    await window.getByRole('tab', { name: 'Cards' }).click();
    await guide.getByText('The decks go in on the Setup tab.').waitFor();
    assert.equal(await outline('setup'), 'solid');

    await window.getByRole('button', { name: /^test/ }).click();
    await window.getByRole('tab', { name: 'Cards' }).click();
    await guide.getByText('Step 3 of 4').waitFor();
    assert.equal(await outline('next'), 'solid');
    await window.getByRole('button', { name: 'Next: Print' }).click();
    await guide.getByText('Step 4 of 4').waitFor();
    assert.equal(await outline('handover'), 'solid');
    await guide.getByRole('button', { name: 'Finish the guide' }).click();
    assert.equal(await guide.count(), 0);
    await window.getByRole('button', { name: 'Show the guide' }).waitFor();
});

test('a default shop opens on the next start without asking, until it is unticked', async () => {
    const asDefault = window.getByLabel('Always start with the shop I pick');
    await window.getByRole('button', { name: 'Switch print shop' }).click();
    assert.equal(await asDefault.isChecked(), false);
    await asDefault.check();
    await chooseShop('printerstudio.de');
    await window.reload();
    await skipSplash();
    await window.locator('.rail').getByText('Print files for printerstudio.de').waitFor();
    assert.equal(await window.locator('.shop-picker').count(), 0);

    await window.getByRole('button', { name: 'Switch print shop' }).click();
    assert.equal(await asDefault.isChecked(), true);
    await asDefault.uncheck();
    await chooseShop('meinspiel.de');
    await window.reload();
    await skipSplash();
    await chooseShop('meinspiel.de');
});

test('the window logged no errors', () => {
    assert.deepEqual(consoleErrors, []);
});
