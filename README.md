# Black Lotus Press

**Your deck, printed.** Black Lotus Press is a free desktop app that turns decks you build in it, or [Moxfield](https://moxfield.com) and [Archidekt](https://archidekt.com) decks, into print-ready card images for the custom playing cards of [meinspiel.de](https://www.meinspiel.de/selbstgestaltete-spielkarten-mit-fotos-gestalten-drucken/) and uploads them to your account, or sends them to the designer of [printerstudio.de](https://www.printerstudio.de/machen/blanko-spielkarten-63x88mm-personalisieren.html), or lays them out as a PDF for your own printer. It takes the exact printings from [Scryfall](https://scryfall.com) or high-resolution images from [MPC Autofill](https://mpcfill.com), cleans them up, upscales them with [Upscayl](https://github.com/upscayl/upscayl-ncnn) and makes them in the colours and size each shop asks for.

![A tour of the app: the splash screen, the choice of print shop, the cards of an order, the card editor comparing an MPC Autofill image with the Scryfall scan, and the press sheet of the deck](site/img/showcase.webp)

**[Download](https://github.com/balatD/black-lotus-press/releases/latest)** for macOS (Apple Silicon), Windows and Linux · **[Website](https://balatd.github.io/black-lotus-press/)** · **[Documentation and FAQ](https://balatd.github.io/black-lotus-press/docs.html)**

> **On a Mac:** the app is not signed with an Apple certificate, so macOS says it "is damaged" or that Apple "could not verify" it. It is neither. Drag it into Applications, then run this once in Terminal (and again after installing a new version by hand):
>
> ```bash
> xattr -cr "/Applications/Black Lotus Press.app"
> ```

## What it does

- Builds a Magic deck right in the order, laid out like Moxfield: searches Scryfall in its syntax or takes a pasted Moxfield, Archidekt, Arena or MTGO list, puts the cards on the commander, main, side and token boards, shows them by type in columns or as stacks of images with the mana curve and colours, and checks the deck against Commander, Standard, Pioneer, Modern, Legacy, Vintage or Pauper.
- Imports Moxfield and Archidekt decks with the boards you choose, and offers non-foil printings for the deck's foils. Switches the cards to their printings in German, French, Japanese or another language Scryfall has, for the whole order or card by card.
- Lets you check and edit every card: quantities, the print order, brightness and contrast, and in one card editor its image. Printings with prices, MPC Autofill images and own images show large, next to the Scryfall scan and zoomable to the pixel.
- Shows every pack or deck as a press sheet, fronts and backs.
- Cleans up the scans, adds 3 mm bleed, handles the copyright line, upscales up to 1200 dpi and makes the print images in sRGB, in the size each shop asks for.
- Opens the shops in a browser window that looks like part of the app, with a panel that lists every step of the hand-over and how far the upload is, and points you to the login form.
- Uploads a lossless image of every card side to your meinspiel.de account, a game per pack of 55 cards, each image in its own resolution and at least that of the profile. You log in and order yourself; the app never sees your password and never pays anything.
- For printerstudio.de, lets you log in, uploads RGB images, fills their designer for 63 × 88 mm cards on Standard stock up to the preview and saves every deck in your account; you confirm the copyright and put the decks into the cart.
- Also prints Yu-Gi-Oh, Pokémon, Lorcana and One Piece cards at home, from a pasted .ydk file, ydke:// link, Pokémon TCG Live, Dreamborn or OPTCGSim list, and Sorcery cards from the link of a sorcerytcg.com deck: the cards come from YGOPRODeck, TCGdex, Lorcast, optcgapi.com and sorcerytcg.com, with their other artworks and printings to pick, Pokémon cards also in German, French, Italian or Spanish, and print at their own size. *Other cards* print from your own images in any size, from tarot to business cards.
- Prints both sides at home for two-sided printing, with the backs laid out for turning the paper on the long or short edge and an offset of their own, and prints the registration marks of a Silhouette Cameo or Portrait with a cut file (DXF or SVG) for print and cut.
- Darkens the edges of the cards on request, so black borders print deep black, and upscales a single card in the card editor to compare it with the Scryfall scan.
- For your own printer, prints the card fronts on A4 or Letter pages through the system's print dialog, or saves them as a PDF: as many cards per page as fit, copies, all cards or only the tokens or one deck, space between the cards, bleed, guides on the page (crop marks, lines from the paper edges, cut lines outside the cards or across the page) and at every card (at its corners or all around, square or round) in the colour, width and style you choose, an offset for printers that pull the paper in early or late, and blank strips at the top and bottom of the paper where nothing prints. The print settings can be saved as the default every new order starts with. A live preview shows each page; both sides of a double-faced card print next to each other, and empty slots on the last page are offered to tokens, so no paper goes to waste.
- Moves an order to another shop, or copies it there, with its cards, images and edits; the upscaled images are kept.
- Exports an order as a file to share, with or without the upscaled images, and imports such files.
- Offers all card backs of MPC Autofill in a searchable gallery.
- Saves an order as an MPC Autofill XML for MPC Autofill's desktop tool and its editor.
- Swaps the Scryfall scan of a card for a high-resolution image from [MPC Autofill](https://mpcfill.com) and recognises which printing each image shows, so custom art stays apart.

The [documentation](https://balatd.github.io/black-lotus-press/docs.html) explains every step and answers common questions.

## Development

Requires Node.js 24 and Google Chrome or Microsoft Edge.

```bash
npm ci
npm run gui:dev        # the app from the sources
npm run dev            # the command-line edition
```

| Script | Does |
|---|---|
| `npm test` | Unit tests of the core in `src/` |
| `npm run typecheck:app` | Type checks the app |
| `npm run test:e2e` | Builds the app and runs the end-to-end tests in Electron |
| `npm run gui:package` | Builds the app for this system into `release/` |
| `npm run test:packaged` | Starts the built app from `release/` and checks it works |
| `npm run build` | Builds the command-line edition into `dist/` |

During development the app and the command-line edition keep their profiles and orders in the project folder. The core lives in `src/`, the Electron app in `app/`, the website in `site/`.

### Releases

The [Build workflow](.github/workflows/build.yml) runs the tests, builds the app and the command-line edition for every system and starts each built app once. Pushing a version tag such as `v1.0.0` turns the result into a draft release with the notes from [CHANGELOG.md](CHANGELOG.md). Publishing the draft also updates the website.

The builds are not signed with a paid certificate, so macOS and Windows warn before the first start; the note above and the documentation explain how to open them.

## Credits

Based on [MPC Proxy Forge](https://github.com/benedikt-wueller/mpc-proxy-forge) by Benedikt Wüller. Card data and images from [Scryfall](https://scryfall.com), decks from [Moxfield](https://moxfield.com) and [Archidekt](https://archidekt.com), Yu-Gi-Oh card data and images from [YGOPRODeck](https://ygoprodeck.com), Pokémon card data and images from [TCGdex](https://tcgdex.dev), Lorcana card data and images from [Lorcast](https://lorcast.com), One Piece card data and images from [optcgapi.com](https://optcgapi.com), Sorcery decks, card data and images from [sorcerytcg.com](https://sorcerytcg.com), card backs and high-resolution card images from [MPC Autofill](https://mpcautofill.github.io), upscaling by [Upscayl](https://github.com/upscayl/upscayl-ncnn). The splash screen's card printer is drawn with Ryan's Anatomy isometric kit ([MIT](tools/anatomy/LICENSE)).

## License

[MIT](LICENSE). The website's typeface, Barlow Semi Condensed, is under the [SIL Open Font License](site/fonts/OFL.txt).

Black Lotus Press is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC. Not affiliated with meinspiel.de, printerstudio.de, Moxfield, Archidekt, Scryfall, MPC Autofill, YGOPRODeck, TCGdex, Lorcast or optcgapi.com. Yu-Gi-Oh! card images belong to Konami, Pokémon card images to The Pokémon Company, Disney Lorcana card images to Disney and Ravensburger, One Piece card images to Eiichiro Oda/Shueisha, Toei Animation and Bandai, Sorcery: Contested Realm card images to Erik's Curiosa Limited.
