import type { HomePrint } from "../model.js";

type Kind<T> = [T] extends [boolean] ? 'boolean' : [T] extends [number] ? 'count' | 'length' : readonly T[];

// The page layout, without the offsets of one's own printer, the copies and the cards to print.
// The order of the fields is the format of the code.
const FIELDS = [
    ['paper', ['a4', 'letter']],
    ['landscape', 'boolean'],
    ['columns', 'count'],
    ['rows', 'count'],
    ['gap', 'length'],
    ['bleed', 'length'],
    ['guides', ['none', 'crop-marks', 'edges', 'cut-lines', 'cut-lines-outside']],
    ['markLength', 'length'],
    ['markOffset', 'length'],
    ['cardGuides', ['none', 'corners', 'full']],
    ['cardGuideCorners', ['square', 'round']],
    ['cardGuideLength', 'length'],
    ['cardGuidePlacement', ['outside', 'center', 'inside']],
    ['guideColor', ['magenta', 'cyan', 'black', 'grey']],
    ['guideWidth', 'length'],
    ['guideStyle', ['solid', 'dashed', 'dotted']],
    ['cutter', ['none', 'silhouette']],
    ['regInset', 'length'],
    ['regLength', 'length'],
    ['regThickness', 'length'],
    ['cutCorners', ['round', 'square']],
    ['sides', ['fronts', 'both']],
    ['flip', ['long', 'short']]
] as const satisfies readonly { [K in keyof HomePrint]-?: readonly [K, Kind<HomePrint[K]>] }[keyof HomePrint][];

export type SharedPrintSettings = Pick<HomePrint, typeof FIELDS[number][0]>;

const PREFIX = 'BLP1:';

export function printSettingsCode(settings: HomePrint): string {
    return PREFIX + FIELDS.map(([key]) => String(settings[key])).join(',');
}

export function readPrintSettingsCode(code: string): SharedPrintSettings {
    const trimmed = code.trim();
    const values = trimmed.startsWith(PREFIX) ? trimmed.slice(PREFIX.length).split(',') : [];
    const read = values.length === FIELDS.length ? FIELDS.map(([, kind], index) => readValue(values[index]!, kind)) : [undefined];
    if (read.includes(undefined)) throw new Error('This is not a print settings code of Black Lotus Press.');
    return Object.fromEntries(FIELDS.map(([key], index) => [key, read[index]])) as SharedPrintSettings;
}

function readValue(value: string, kind: 'boolean' | 'count' | 'length' | readonly string[]): string | number | boolean | undefined {
    if (kind === 'boolean') return value === 'true' ? true : value === 'false' ? false : undefined;
    if (typeof kind !== 'string') return kind.includes(value) ? value : undefined;
    const number = Number(value);
    const valid = value !== '' && Number.isFinite(number) && (kind === 'length' ? number >= 0 : Number.isInteger(number) && number >= 1);
    return valid ? number : undefined;
}
