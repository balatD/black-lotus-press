import fs from 'node:fs/promises';
import { DEFAULT_HOME_PRINT, printDefault, type PrintDefault } from "../model.js";
import { dataPath } from "./paths.js";
import { writeJsonFile } from "./jsonStore.js";
import { exists } from "../utils/fs.js";

function printDefaultFile() {
    return dataPath('config', 'print-default.json');
}

// Undefined until one is saved. Settings added in later versions take the app's own values.
export async function loadPrintDefault(): Promise<PrintDefault | undefined> {
    if (!await exists(printDefaultFile())) return undefined;
    const saved = JSON.parse(await fs.readFile(printDefaultFile(), 'utf-8')) as Partial<PrintDefault>;
    return printDefault({ ...DEFAULT_HOME_PRINT, ...saved, copies: DEFAULT_HOME_PRINT.copies, cards: DEFAULT_HOME_PRINT.cards });
}

export async function savePrintDefault(settings: PrintDefault): Promise<void> {
    await writeJsonFile(printDefaultFile(), settings);
}
