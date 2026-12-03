# Hanzi Buddy 汉

A small always-on-top macOS helper for reading Chinese. Copy (or highlight + hotkey) any Simplified Chinese text and it shows tone-colored pinyin, an English translation, word-by-word dictionary meanings, details for each character, read-aloud, and a saved list with flashcard review. It can sit on screen as a floating card or a bar along the bottom, or stay hidden until you press the hotkey (see [Layouts](#layouts)).

## Run

```bash
nvm use            # Node 26 (see .nvmrc)
npm install        # also downloads the CC-CEDICT dictionary into data/
npm start          # builds and launches
```

The app lives in the menu bar as **汉** (no Dock icon). Closing the card or strip (✕) puts it away: copying text won't bring it back. Reopen it with the hotkey or from the menu bar, or quit from there.

## Using it

- **Copy** any text containing Chinese (≤300 chars) and the card updates. Toggle with the ● button or the menu bar. Items password managers mark as concealed are ignored.
- **Highlight + ⌘⇧Y** grabs selected text without you copying it. The first time, macOS asks you to allow the app (shows as *Electron* while in dev) under System Settings → Privacy & Security → Accessibility. Your clipboard is restored afterward, including images, files and rich text. Pick a different hotkey under **Hotkey** in the 汉 menu.
- **Tone colors**: 1st tone red, 2nd yellow-brown, 3rd green, 4th blue, neutral grey. Turn them off with **Tone colors** in the 汉 menu.
- **Click any character** in a lookup for its details: every reading with its meanings (the one used here first), and words that use it. Click one of those words to look it up; Esc or ← goes back.
- **🔊 Listen / 🐢 Slow** reads aloud with the macOS Tingting voice (offline).
- **☆ Save** the phrase, or ☆ individual words in *Word by word*. Removing a saved item asks you to click twice, because its note and review history go with it.
- **Saved**: sort by **Recent**, **Pinyin A–Z** or **Needs practice**, search (tone marks optional: `xihuan` finds 喜欢), add notes (✎), delete, and **Export** to CSV (Anki-importable).
- **Review**: flashcards. Click or press Space to reveal, then **1** = Again, **2** = Got it. Missed words come up more often.

## Privacy

Phrase translation sends the text you look up to Google Translate and MyMemory. With **Watch clipboard** on, that includes any Chinese text you copy. Nothing is sent until you answer the notice on first launch, and you can switch it off any time with **Online translation** in the 汉 menu. Pinyin, word meanings, speech and your saved words stay on your Mac.

## Layouts

Pick one under the 汉 menu, or cycle through them with the button left of ● in the header (it shows the layout you'll switch to).

- **Floating card** (default): the card described above.
- **Bottom strip**: the lookup as one wide bar docked along the bottom of the screen. Hanzi with pinyin on the left, translation in the middle, Listen and Save on the right. It follows the clipboard like the card. Saved and Review aren't shown in the strip; switch back to the card for them. Clicking a word reads it aloud.
- **Hidden**: see below.

## Hidden mode

No window at all. Turn it on with **Hidden** in the 汉 menu (switch back with **▣** in the popup or the same menu).

- Highlight Chinese text anywhere. The menu bar changes to **汉 ⌘⇧Y** to show it's ready.
- Press **⌘⇧Y** to open a popup next to your mouse with the full lookup (save, listen, character details, Saved/Review tabs all work).
- **Esc**, ⌘⇧Y again, or clicking anywhere else closes it and returns focus to the app you were reading in.
- Copying text doesn't open anything in hidden mode; only the hotkey does.

Highlights are read by a small native helper (`native/selection-watcher.c`, compiled to `bin/` on build) through the macOS Accessibility API. It only passes along selections that contain Chinese characters and never reads password fields. For Chrome-family browsers it turns on Chrome's accessibility support (the same flag screen readers use) so page selections are readable. This can slow Chrome on heavy pages, and may last until you restart Chrome, even after quitting Hanzi Buddy. If an app doesn't expose its selection, ⌘⇧Y falls back to sending ⌘C through `native/clipboard-grab.m`. Debug the helper with `SELECTION_WATCHER_DEBUG=1 ./bin/selection-watcher`.

## How it works

| Piece | Source |
|---|---|
| Pinyin (context-aware: 银行 háng / 行走 xíng) | `pinyin-pro`, offline |
| Word segmentation (fewest words, then most even lengths) + meanings | CC-CEDICT, offline |
| Character details | CC-CEDICT readings and example words (no frequency data, so two-character words and entries with more senses come first); `pinyin-pro` readings for characters the dictionary lacks |
| Phrase translation | Google Translate free endpoint; MyMemory (free, ~5000 chars/day) is also asked if Google is slow (>1.5s) or fails. Without internet you still get pinyin + word meanings. |
| Speech | macOS `say` |
| Data | `~/Library/Application Support/Hanzi Buddy/` (`saved.json`, `settings.json`) |

## Code

```
src/main/      main.ts (window, modes, tray, hotkey, IPC) · lookup.ts · capture.ts · selection.ts · speech.ts · storage.ts
native/        selection-watcher.c — highlight watcher for hidden mode · clipboard-grab.m — ⌘C that restores the clipboard
src/preload/   preload.ts — typed bridge (HanziApi in src/shared/types.ts)
src/renderer/  index.html · styles.css · app.ts
src/shared/    types.ts (shared types + settings constants) · hotkey.ts · saved-order.ts — used by both sides
test/          lookup, character details, storage and selection tests
```

- `npm run typecheck` runs `tsc --noEmit`; the build uses esbuild (`scripts/build.mjs`).
- `npm test` runs the tests. The lookup tests need the dictionary from `npm install`; the others don't. If the download failed, retry with `node scripts/fetch-dict.mjs`.
- `npm run dist` builds `release/Hanzi Buddy-*.dmg` for this Mac's architecture, and stops if the dictionary can't be downloaded. It's ad-hoc signed, not notarized, so other Macs will warn on first open and macOS may ask for Accessibility again after each new build.
- `npm run test:lookup -- 我喜欢学中文` tests the lookup pipeline from the CLI.
- `HANZI_SNAPSHOT=/some/dir npm start` saves a PNG of the card after each lookup (for debugging).
- Window placement for each layout is in `cardBounds()`, `stripBounds()` and `popupBounds()` in `main.ts`.

Dictionary: [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict), CC BY-SA 4.0.
