import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadPrintDefault, savePrintDefault } from "./printDefaultManager.js";
import { DEFAULT_HOME_PRINT, printDefault } from "../model.js";
import { setDataRoot } from "./paths.js";

afterEach(() => setDataRoot(process.cwd()));

test('the print default is saved for all orders, without the copies and the cards to print of the one it came from', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'proxy-forge-'));
    setDataRoot(root);
    assert.equal(await loadPrintDefault(), undefined);

    await savePrintDefault(printDefault({ ...DEFAULT_HOME_PRINT, paper: 'letter', guides: 'cut-lines', offsetY: 2, copies: 3, cards: 'tokens' }));

    const saved = await loadPrintDefault();
    assert.equal(saved?.paper, 'letter');
    assert.equal(saved?.guides, 'cut-lines');
    assert.deepEqual([saved?.offsetX, saved?.offsetY], [0, 2], 'the moved cards belong to the printer');
    assert.ok(saved && !('copies' in saved) && !('cards' in saved));
});

test('a print default saved by an older version takes the app\'s own values for the settings it lacks', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'proxy-forge-'));
    setDataRoot(root);
    await fs.mkdir(path.join(root, 'config'), { recursive: true });
    await fs.writeFile(path.join(root, 'config', 'print-default.json'), JSON.stringify({ paper: 'letter', copies: 5 }));

    assert.deepEqual(await loadPrintDefault(), printDefault({ ...DEFAULT_HOME_PRINT, paper: 'letter' }));
});
