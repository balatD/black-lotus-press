import type { MpcfillCard } from "../clients/mpcfill.js";
import type { Recognition } from "./recognise.js";

export interface MpcfillFilter {
    query: string;
    sources: string[];
    tags: string[];
    minimumDpi: number;
    // Recognised as custom art, altered art, a custom frame or another name.
    hideUnofficial: boolean;
    nsfw: NsfwImages;
}

export type NsfwImages = 'hide' | 'show' | 'only';

// Ranked is the order of MPC Autofill's search.
export type MpcfillSort = 'ranked' | 'dpi' | 'source' | 'name';

export function passesNsfw(image: MpcfillCard, nsfw: NsfwImages) {
    return nsfw === 'show' || image.tags.includes('NSFW') === (nsfw === 'only');
}

export function filterMpcfillImages(images: MpcfillCard[], filter: MpcfillFilter, recognitions: Record<string, Recognition>) {
    const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);

    return images.filter(image => {
        const text = [image.name, image.sourceName, ...image.tags].join('\n').toLowerCase();
        return words.every(word => text.includes(word))
            && (filter.sources.length === 0 || filter.sources.includes(image.sourceName))
            && (filter.tags.length === 0 || image.tags.some(tag => filter.tags.includes(tag)))
            && image.dpi >= filter.minimumDpi
            && !(filter.hideUnofficial && recognitions[image.identifier]?.unofficial)
            && passesNsfw(image, filter.nsfw);
    });
}

export function sortMpcfillImages(images: MpcfillCard[], sort: MpcfillSort) {
    return [...images].sort((a, b) => {
        switch (sort) {
            case 'ranked':
                return 0;
            case 'dpi':
                return b.dpi - a.dpi;
            case 'source':
                return a.sourceName.localeCompare(b.sourceName);
            case 'name':
                return a.name.localeCompare(b.name);
        }
    });
}
