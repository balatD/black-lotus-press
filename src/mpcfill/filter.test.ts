import { test } from "node:test";
import assert from "node:assert/strict";
import type { MpcfillCard } from "../clients/mpcfill.js";
import { filterMpcfillImages, type MpcfillFilter, sortMpcfillImages } from "./filter.js";

function image(identifier: string, extra: Partial<MpcfillCard> = {}): MpcfillCard {
    return { identifier, name: 'Sol Ring', extension: 'png', sourceName: 'Chilli', dpi: 800, tags: [], ...extra };
}

const all: MpcfillFilter = { query: '', sources: [], tags: [], minimumDpi: 0, hideUnofficial: false, nsfw: 'show' };
const ids = (images: MpcfillCard[]) => images.map(image => image.identifier);

test('filterMpcfillImages finds every word of the search in the name, the source or a tag', () => {
    const images = [image('a', { name: 'Sol Ring (Borderless) [2XM]' }), image('b', { sourceName: 'ErikHalfStack' }), image('c', { tags: ['Full Art'] })];

    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, query: 'sol borderless' }, {})), ['a']);
    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, query: 'erik' }, {})), ['b']);
    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, query: ' FULL art ' }, {})), ['c']);
    assert.deepEqual(ids(filterMpcfillImages(images, all, {})), ['a', 'b', 'c']);
});

test('filterMpcfillImages keeps the images of any chosen source and with any chosen tag', () => {
    const images = [image('a', { sourceName: 'Chilli', tags: ['Full Art'] }), image('b', { sourceName: 'Erik', tags: ['Borderless'] }), image('c', { sourceName: 'Hathwellcrisping' })];

    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, sources: ['Chilli', 'Erik'] }, {})), ['a', 'b']);
    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, tags: ['Borderless', 'Full Art'] }, {})), ['a', 'b']);
    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, sources: ['Chilli'], tags: ['Borderless'] }, {})), []);
});

test('filterMpcfillImages leaves out images below the minimum resolution and, when asked, those recognised as custom art', () => {
    const images = [image('low', { dpi: 300 }), image('high', { dpi: 1200 }), image('custom', { dpi: 1200 })];
    const recognitions = { low: { printings: [], unofficial: false }, high: { printings: [], unofficial: false }, custom: { printings: [], unofficial: true } };

    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, minimumDpi: 600 }, recognitions)), ['high', 'custom']);
    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, hideUnofficial: true }, recognitions)), ['low', 'high']);
});

test('filterMpcfillImages hides the NSFW images, shows them with the others or shows only them', () => {
    const images = [image('safe'), image('nsfw', { tags: ['NSFW', 'Full Art'] })];

    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, nsfw: 'hide' }, {})), ['safe']);
    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, nsfw: 'hide', tags: ['Full Art'] }, {})), []);
    assert.deepEqual(ids(filterMpcfillImages(images, all, {})), ['safe', 'nsfw']);
    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, tags: ['NSFW'] }, {})), ['nsfw']);
    assert.deepEqual(ids(filterMpcfillImages(images, { ...all, nsfw: 'only' }, {})), ['nsfw']);
});

test('sortMpcfillImages keeps the ranking of MPC Autofill, and among equals when sorting by resolution, source or name', () => {
    const images = [image('a', { dpi: 600, sourceName: 'b', name: 'Zed' }), image('b', { dpi: 1200, sourceName: 'a', name: 'Ann' }), image('c', { dpi: 600, sourceName: 'a', name: 'Ann' })];

    assert.deepEqual(ids(sortMpcfillImages(images, 'ranked')), ['a', 'b', 'c']);
    assert.deepEqual(ids(sortMpcfillImages(images, 'dpi')), ['b', 'a', 'c']);
    assert.deepEqual(ids(sortMpcfillImages(images, 'source')), ['b', 'c', 'a']);
    assert.deepEqual(ids(sortMpcfillImages(images, 'name')), ['b', 'c', 'a']);
});
