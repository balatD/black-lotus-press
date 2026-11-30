import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_HOME_PRINT, type HomePrint } from "../model.js";
import { printSettingsCode, readPrintSettingsCode } from "./settingsCode.js";

const layout = {
    paper: 'letter', landscape: true, columns: 4, rows: 2, gap: 2, bleed: 0.5, guides: 'cut-lines-outside',
    cardGuides: 'corners', cardGuideCorners: 'round', cardGuideLength: 10, cardGuidePlacement: 'inside', guideColor: 'cyan', guideWidth: 0.25, guideStyle: 'dotted',
    markLength: 8, markOffset: 0, cutter: 'silhouette', regInset: 12.5, regLength: 15, regThickness: 0.5, cutCorners: 'square', sides: 'both', flip: 'short'
} as const;
const custom: HomePrint = { ...DEFAULT_HOME_PRINT, ...layout };

test('a print settings code carries the page layout from one order to another', () => {
    const code = printSettingsCode(custom);

    assert.match(code, /^BLP1:/);
    assert.deepEqual(readPrintSettingsCode(code), layout);
    assert.deepEqual(readPrintSettingsCode(printSettingsCode(DEFAULT_HOME_PRINT)), readPrintSettingsCode(printSettingsCode({ ...DEFAULT_HOME_PRINT, copies: 3 })));
});

test('a print settings code leaves out the offsets of the printer, the copies and the cards to print', () => {
    const read = readPrintSettingsCode(printSettingsCode({ ...custom, offsetX: 2, offsetY: -1, backOffsetX: 1, backOffsetY: 1, copies: 4, cards: { deck: 'https://moxfield.com/decks/x' } }));

    for (const key of ['offsetX', 'offsetY', 'backOffsetX', 'backOffsetY', 'copies', 'cards']) assert.ok(!(key in read), key);
});

test('a print settings code is read with the spaces and line breaks of a chat around it', () => {
    assert.deepEqual(readPrintSettingsCode(` \n${printSettingsCode(custom)}\n `), readPrintSettingsCode(printSettingsCode(custom)));
});

test('readPrintSettingsCode refuses what is no print settings code', () => {
    const code = printSettingsCode(DEFAULT_HOME_PRINT);
    const values = code.slice('BLP1:'.length).split(',');
    const changed = (index: number, value: string) => `BLP1:${values.map((v, i) => i === index ? value : v).join(',')}`;

    for (const wrong of ['', 'hello', 'BLP1:', code.slice('BLP1:'.length), `${code},extra`, code.replace('BLP1:', 'BLP2:'),
        changed(0, 'a3'), changed(1, 'yes'), changed(2, '0'), changed(3, '2.5'), changed(4, '-1'), changed(5, 'wide'), changed(6, '')]) {
        assert.throws(() => readPrintSettingsCode(wrong), /not a print settings code/, wrong);
    }
});
