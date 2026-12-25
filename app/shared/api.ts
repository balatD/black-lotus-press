import type { DeckConfig, GpuStats, ListTcg, MpcfillImage, Order, OrderCard, PlaywrightChannel, PrintDefault, ProcessingProfile, ProgressEvent, ScryfallCard, Shop, TcgCard, UploadedGame } from "../../src/model.js";
import type { MpcfillCard } from "../../src/clients/mpcfill.js";
import type { Recognition } from "../../src/mpcfill/recognise.js";
import type { DeckEntry, FoundCard } from "../../src/decks.js";

// A job of the main process, or the shop's browser that stays open after an upload.
export interface Task {
    id: number;
    kind: 'import' | 'process' | 'upload' | 'upscayl' | 'mpcfill' | 'browser';
    title: string;
    order?: string;
    deck?: string;
    stoppable: boolean;
}

// A newer release: to download from the website, being downloaded, or downloaded and installed on quit or restart.
export interface Update {
    version: string;
    state: 'available' | 'downloading' | 'ready';
}

// Everything the window can ask the main process to do.
export interface Api {
    // Files that cannot be read are left out and named.
    listProfiles(): Promise<{ profiles: ProcessingProfile[], unreadable: string[] }>;
    saveProfile(profile: ProcessingProfile): Promise<void>;
    // Saves the profile under its new name; the orders that took it over keep their settings under the new name.
    renameProfile(from: string, profile: ProcessingProfile): Promise<void>;
    deleteProfile(profile: ProcessingProfile): Promise<void>;
    installUpscayl(binaryFile: string, modelsDirectory: string): Promise<string[]>;
    listUpscaylModels(modelsDirectory: string): Promise<string[]>;
    chooseFolder(): Promise<string | undefined>;

    listOrders(): Promise<{ orders: Order[], unreadable: string[] }>;
    saveOrder(order: Order): Promise<void>;
    deleteOrder(order: Order): Promise<void>;
    // The order keeps its name; its print images are made anew in the other shop's format.
    moveOrder(order: Order, shop: Shop): Promise<void>;
    // A copy under a new name, with the processed downloads, so nothing is upscaled again.
    copyOrder(order: Order, shop: Shop, name: string): Promise<void>;
    // With its images and the games of the last upload.
    renameOrder(order: Order, name: string): Promise<void>;
    // Every card back of MPC Autofill, in its order.
    listCardbacks(): Promise<MpcfillCard[]>;
    previewCardBack(driveId: string): Promise<string>;
    // Asks where to save the order file; the path, or undefined when the dialog was cancelled.
    saveMpcfillXml(order: Order): Promise<string | undefined>;
    // Asks where to save the PDF of a home order and opens it in the PDF viewer; the path, or undefined when the dialog was cancelled.
    saveHomePdf(order: Order): Promise<string | undefined>;
    // An SVG or a DXF, as the file name chosen ends.
    saveCutFile(order: Order): Promise<string | undefined>;
    // Opens the system's print dialog for the pages of a home order; false when the dialog was cancelled.
    printHome(order: Order): Promise<boolean>;
    // The print settings new home printer orders start with; undefined until saved.
    loadPrintDefault(): Promise<PrintDefault | undefined>;
    savePrintDefault(settings: PrintDefault): Promise<void>;
    // Asks where to save the order for another computer; the path, or undefined when the dialog was cancelled.
    exportOrder(order: Order, withImages: boolean): Promise<string | undefined>;
    // Asks for an exported order and adds it under a free name; undefined when the dialog was cancelled.
    importOrder(): Promise<Order | undefined>;
    openOrderFolder(order: Order): Promise<void>;

    // Long-running jobs report through onProgress and show up in the tasks; only one runs at a time.
    // In a language, the cards come in their printings in it where Scryfall has them, and the notes name the others.
    importDeck(deck: DeckConfig, channel: PlaywrightChannel, language: string | undefined): Promise<{ name: string, cards: OrderCard[], notes: string[] }>;
    // A pasted Magic list as cards for a deck built in an order; the notes name the lines and cards that were not used.
    resolveDeckList(text: string): Promise<{ entries: DeckEntry[], notes: string[] }>;
    // A pasted Yu-Gi-Oh or Pokémon list; the notes name the lines that were not found and the cards that print from another image.
    importDeckList(deck: DeckConfig, tcg: ListTcg, language: string): Promise<{ cards: OrderCard[], notes: string[] }>;
    // The printings of the order's Magic cards in the language, by the id of the printing each replaces.
    translatePrintings(order: Order, language: string): Promise<{ printings: Record<string, ScryfallCard>, notes: string[] }>;
    processImages(order: Order): Promise<void>;
    // Makes these faces anew from the download on, then processes what is missing.
    reprocessImages(order: Order, files: string[]): Promise<void>;
    clearImages(order: Order): Promise<void>;
    // The faces of one card, without the shared card back; the other cards' images stay as they are.
    processCard(order: Order, cardId: string): Promise<void>;
    // A game per pack, with an image per card side. The browser stays open after the upload while a game is not saved; it stays a task until closed.
    // Goes on after the games of the packs done before. A pack that fails returns the games made until then, with the error.
    uploadPacks(order: Order, done: UploadedGame[]): Promise<{ games: UploadedGame[], error?: string }>;
    // Fills a printerstudio.de designer per deck up to its preview; the browser stays open like after uploadPacks.
    sendToPrinterstudio(order: Order): Promise<void>;
    // The sharpest MPC Autofill images that show the printings, by card id, for the cards without an own or MPC Autofill image.
    pickMpcfillImages(order: Order): Promise<Record<string, MpcfillImage>>;
    listTasks(): Promise<Task[]>;
    // Brings the window of meinspiel.de or printerstudio.de to the front, while it is open.
    showShopBrowser(): Promise<void>;
    // Stopping a browser task closes its browser.
    stopTask(id: number): Promise<void>;

    imageStatus(order: Order): Promise<{ version: string, files: Record<string, number> }>;
    gpuStats(): Promise<GpuStats>;

    searchPrintings(card: Pick<OrderCard, 'name' | 'printing'>, language?: string): Promise<ScryfallCard[]>;
    searchTokens(name: string): Promise<ScryfallCard[]>;
    searchCards(name: string): Promise<ScryfallCard[]>;
    // A page of the cards matching a query in Scryfall's syntax.
    searchDeckCards(query: string, page: number): Promise<{ cards: FoundCard[], total: number, more: boolean }>;
    // The cards with these Scryfall ids, such as the tokens the cards of a deck make.
    findCardsById(ids: string[]): Promise<FoundCard[]>;
    // The other artworks of a Yu-Gi-Oh card, or the printings of a Pokémon card in a language, by the card's name.
    searchTcgCards(tcg: TcgCard['tcg'], name: string, language: string): Promise<TcgCard[]>;
    // The MPC Autofill images of a face of the card, NSFW ones too, in MPC Autofill's order.
    searchMpcfill(card: Pick<OrderCard, 'name' | 'printing' | 'isToken'>, face: 'front' | 'back'): Promise<MpcfillCard[]>;
    // Loads the Scryfall scans the comparison needs; the window asks for a few at a time to show the progress.
    loadPrintingScans(face: 'front' | 'back', printings: ScryfallCard[]): Promise<void>;
    // Which of the printings each image shows; slow the first time, so the window asks for a few images at a time.
    recogniseMpcfill(face: 'front' | 'back', printings: ScryfallCard[], images: MpcfillCard[]): Promise<Record<string, Recognition>>;
    // Returns the stored file name, or undefined when the dialog was cancelled.
    pickCustomImage(): Promise<string | undefined>;
    // Images of other cards, one card each, in any orientation, named after their files.
    pickCardImages(): Promise<{ file: string, name: string }[]>;
    // The clipboard of the window only takes text while the window has the focus.
    copyText(text: string): Promise<void>;

    // The newer release found since the start, if any; changes arrive through onUpdate.
    updateStatus(): Promise<Update | undefined>;
    // Quits, installs the downloaded update and starts the new version.
    installUpdate(): Promise<void>;
}

export const API_METHODS = [
    'listProfiles', 'saveProfile', 'renameProfile', 'deleteProfile', 'installUpscayl', 'listUpscaylModels', 'chooseFolder',
    'listOrders', 'saveOrder', 'deleteOrder', 'moveOrder', 'copyOrder', 'renameOrder', 'listCardbacks', 'previewCardBack', 'saveMpcfillXml', 'saveHomePdf', 'saveCutFile', 'printHome', 'loadPrintDefault', 'savePrintDefault', 'exportOrder', 'importOrder', 'openOrderFolder',
    'importDeck', 'resolveDeckList', 'importDeckList', 'translatePrintings', 'processImages', 'reprocessImages', 'clearImages', 'processCard', 'uploadPacks', 'sendToPrinterstudio', 'pickMpcfillImages', 'listTasks', 'showShopBrowser', 'stopTask',
    'imageStatus', 'gpuStats', 'searchPrintings', 'searchTokens', 'searchCards', 'searchDeckCards', 'findCardsById', 'searchTcgCards', 'searchMpcfill', 'loadPrintingScans', 'recogniseMpcfill', 'pickCustomImage', 'pickCardImages', 'copyText', 'updateStatus', 'installUpdate'
] as const satisfies readonly (keyof Api)[];

// Fails to compile when a method of Api is missing from API_METHODS.
export const allMethodsListed: Exclude<keyof Api, (typeof API_METHODS)[number]> extends never ? true : false = true;

export type Bridge = Api & {
    onProgress(listener: (event: ProgressEvent) => void): () => void;
    onTasks(listener: (tasks: Task[]) => void): () => void;
    onUpdate(listener: (update: Update) => void): () => void;
};
