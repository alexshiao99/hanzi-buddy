import { writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  screen,
  shell,
  Tray,
} from 'electron';
import { canTranslate, type AppMode, type IncomingSource, type Lang, type SavedItem, type Settings, type Voice } from '../shared/types';
import {
  doubleTapModifier,
  HOTKEY_CHOICES,
  hotkeyLabel as formatHotkey,
  TRANSLATE_HOTKEY_CHOICES,
  translateHotkeyLabel,
  translateHotkeyMenuLabel,
} from '../shared/hotkey';
import { IS_MAC } from '../shared/platform';
import { DoubleTapWatcher } from './double-tap';
import { ClipboardWatcher, grabSelection, hasAccessibility, MAX_LEN } from './capture';
import { EnglishDictionary } from './english';
import { detectLang, Dictionary, translate, type Direction } from './lookup';
import { SelectionWatcher } from './selection';
import { speak } from './speech';
import { SavedStore, SettingsStore } from './storage';

// Exit at once (app.quit() is async and would let this copy start up first); the running one gets 'second-instance'.
if (!app.requestSingleInstanceLock()) app.exit(0);

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let dict: Dictionary | null = null;
let english: EnglishDictionary | null = null;
let settings: SettingsStore;
/** One saved list per language being learned. */
let saved: Record<Lang, SavedStore>;
let watcher: ClipboardWatcher;
let selection: SelectionWatcher;
let doubleTap: DoubleTapWatcher;
/** The tab the renderer is showing. */
let currentView = 'lookup';
let dialogOpen = false;

/** bin/ and data/ sit in the project during development and in the app's resources folder once packaged. */
const resourcePath = (...parts: string[]) =>
  path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), ...parts);
const helperPath = (name: string) => resourcePath('bin', IS_MAC ? name : `${name}.exe`);

/** Without the dictionary file, lookups still give pinyin and translation; word meanings are just empty. */
function getDict(): Dictionary {
  if (dict) return dict;
  try {
    dict = new Dictionary(resourcePath('data', 'cedict.txt'));
  } catch {
    dict = new Dictionary();
    notice('The dictionary file is missing, so word meanings are unavailable. Run npm install to download it.', 'dictionary missing');
  }
  return dict;
}

/** Without the English word list, English lookups still get the online translation; 音标 and word meanings are empty. */
function getEnglish(): EnglishDictionary {
  if (english) return english;
  try {
    english = new EnglishDictionary(resourcePath('data', 'processed', 'english.tsv'));
  } catch {
    english = new EnglishDictionary();
    notice('The English word list is missing, so 音标 and word meanings are unavailable. Run npm install to build it.', 'English list missing');
  }
  return english;
}
const isHidden = () => settings.get().mode === 'hidden';
const hotkeyLabel = () => formatHotkey(settings.get().hotkey);

// ---- window placement ---------------------------------------------------------------------------
// One window serves every mode; only its placement and size change.

const CARD_SIZE = { width: 400, height: 420 };
const POPUP_SIZE = { width: 380, height: 360 };
const STRIP_HEIGHT = 140;
const STRIP_MAX_WIDTH = 1200;
const MIN_SIZE: Record<AppMode, [width: number, height: number]> = {
  card: [330, 170],
  strip: [520, 96],
  hidden: [330, 170],
};

function cardBounds() {
  const saved = settings.get().bounds;
  if (saved) {
    const area = screen.getDisplayMatching(saved).workArea;
    const visible =
      saved.x < area.x + area.width - 40 && saved.x + saved.width > area.x + 40 &&
      saved.y >= area.y - 10 && saved.y < area.y + area.height - 40;
    if (visible) return saved;
  }
  const area = screen.getPrimaryDisplay().workArea;
  return {
    ...CARD_SIZE,
    x: area.x + area.width - CARD_SIZE.width - 24,
    y: area.y + area.height - CARD_SIZE.height - 24,
  };
}

/** Docked along the bottom of the main screen, centered. */
function stripBounds() {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(area.width - 48, STRIP_MAX_WIDTH);
  return {
    width,
    height: STRIP_HEIGHT,
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + area.height - STRIP_HEIGHT - 12,
  };
}

function boundsFor(mode: AppMode) {
  if (mode === 'hidden') return popupBounds();
  return mode === 'strip' ? stripBounds() : cardBounds();
}

/** Just below the mouse pointer, flipped above it / clamped so it stays on screen. */
function popupBounds() {
  const cursor = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(cursor).workArea;
  const { width, height } = POPUP_SIZE;
  let x = cursor.x - 40;
  let y = cursor.y + 18;
  if (y + height > area.y + area.height) y = cursor.y - height - 12;
  x = Math.max(area.x + 8, Math.min(x, area.x + area.width - width - 8));
  y = Math.max(area.y + 8, Math.min(y, area.y + area.height - height - 8));
  return { x, y, width, height };
}

function createWindow(): BrowserWindow {
  const { mode } = settings.get();
  const [minWidth, minHeight] = MIN_SIZE[mode];
  const w = new BrowserWindow({
    ...boundsFor(mode),
    minWidth,
    minHeight,
    frame: false,
    transparent: true,
    resizable: true,
    hasShadow: true,
    skipTaskbar: true,
    fullscreenable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  applyAlwaysOnTop(w, isHidden() || settings.get().alwaysOnTop);
  w.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  w.once('ready-to-show', () => {
    if (!isHidden()) w.showInactive();
  });

  // Only the card's position is remembered; the strip docks and the popup opens at the cursor.
  let saveTimer: NodeJS.Timeout | undefined;
  const saveBounds = () => {
    if (settings.get().mode !== 'card') return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => settings.set({ bounds: w.getBounds() }), 400);
  };
  w.on('moved', saveBounds);
  w.on('resized', saveBounds);

  // In hidden mode the popup goes away as soon as you click elsewhere.
  w.on('blur', () => {
    if (isHidden() && !dialogOpen) hidePopup();
  });

  // Closing hides to the menu bar instead of quitting.
  w.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      putAway();
    }
  });

  w.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  return w;
}

function applyAlwaysOnTop(w: BrowserWindow, onTop: boolean): void {
  w.setAlwaysOnTop(onTop, 'floating');
  w.setVisibleOnAllWorkspaces(onTop, { visibleOnFullScreen: true });
}

/** macOS can hide a whole app, and then it can't show windows until it's unhidden. Windows has no such state. */
function unhideApp(): void {
  if (IS_MAC && app.isHidden()) app.show();
}

/** Card and strip: show without stealing focus from what you're reading. They're never hidden in those modes. */
function showCard(): void {
  if (!win) return;
  unhideApp();
  if (!win.isVisible()) win.showInactive();
}

/** Hidden mode: open at the cursor and take focus so Esc / clicking away dismisses it. */
function showPopup(): void {
  if (!win) return;
  if (!win.isVisible()) win.setBounds(popupBounds());
  app.focus({ steal: true });
  win.show();
  win.focus();
}

/**
 * ✕ / closing the window. There's no hidden card or strip: putting either away switches to hidden
 * mode, and in hidden mode it closes the popup.
 */
function putAway(): void {
  if (isHidden()) hidePopup();
  else updateSettings({ mode: 'hidden' });
}

function hidePopup(): void {
  if (!win?.isVisible()) return;
  win.hide();
  if (IS_MAC) app.hide(); // hands focus back to the app you were reading in (Windows does that by itself)
}

function applyMode(mode: AppMode): void {
  if (!win) return;
  win.setMinimumSize(...MIN_SIZE[mode]); // before resizing, so a smaller mode isn't held at the old minimum
  if (mode === 'hidden') {
    hasAccessibility(true); // prompts only if not yet allowed
    selection.start();
    applyAlwaysOnTop(win, true);
    hidePopup();
  } else {
    selection.stop();
    trayFlash = ''; // the card shows notices itself
    unhideApp(); // the popup hides the whole app
    applyAlwaysOnTop(win, settings.get().alwaysOnTop);
    win.setBounds(boundsFor(mode));
    win.showInactive();
  }
  updateTrayTitle();
}

// ---- incoming text & notices ----------------------------------------------------------------------

/** Messages sent before the page has loaded would be lost, so those wait for it. */
function sendToRenderer(channel: string, ...args: unknown[]): void {
  if (!win) return;
  const { webContents } = win;
  if (webContents.isLoading()) webContents.once('did-finish-load', () => webContents.send(channel, ...args));
  else webContents.send(channel, ...args);
}

function sendIncoming(text: string, source: IncomingSource): void {
  if (isHidden()) {
    if (source === 'clipboard') return; // hidden mode only reacts to the hotkey
    showPopup();
  } else {
    showCard();
  }
  sendToRenderer('incoming-text', text, source);
  snapshot();
}

/** Dev aid: HANZI_SNAPSHOT=/some/dir saves a PNG of the window shortly after each lookup. */
function snapshot(): void {
  const dir = process.env.HANZI_SNAPSHOT;
  if (!dir || !win) return;
  const w = win;
  setTimeout(async () => {
    const img = await w.webContents.capturePage();
    writeFileSync(path.join(dir, `snapshot-${Date.now()}.png`), img.toPNG());
  }, 2500);
}

let trayFlash = '';
let flashTimer: NodeJS.Timeout | undefined;
/** In card mode notices appear as a toast; in hidden mode they flash briefly in the menu bar (on Windows, a notification). */
function notice(message: string, short = message): void {
  if (isHidden()) {
    if (!IS_MAC) {
      tray?.displayBalloon({ title: 'Hanzi Buddy', content: message, iconType: 'info', respectQuietTime: true });
      return;
    }
    trayFlash = short;
    updateTrayTitle();
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      trayFlash = '';
      updateTrayTitle();
    }, 2500);
    return;
  }
  showCard();
  sendToRenderer('notice', message);
}

function updateSettings(patch: Partial<Settings>): Settings {
  const prev = settings.get();
  if (patch.translateHotkey && patch.translateHotkey !== prev.translateHotkey && !applyTranslateHotkey(patch.translateHotkey)) {
    applyTranslateHotkey(prev.translateHotkey);
    notice(`${translateHotkeyLabel(patch.translateHotkey)} is used by another app.`, 'hotkey unavailable');
    patch = { ...patch, translateHotkey: prev.translateHotkey };
  }
  if (patch.hotkey && !setHotkey(patch.hotkey)) patch = { ...patch, hotkey: prev.hotkey };
  const next = settings.set(patch);
  if (patch.watchClipboard !== undefined) {
    if (next.watchClipboard) watcher.start();
    else watcher.stop();
  }
  if (patch.alwaysOnTop !== undefined && win && !isHidden()) applyAlwaysOnTop(win, next.alwaysOnTop);
  if (next.mode !== prev.mode) applyMode(next.mode);
  sendToRenderer('settings', next);
  rebuildTrayMenu();
  return next;
}

// ---- hotkey -------------------------------------------------------------------------------------

let grabbing = false;
async function onHotkey(): Promise<void> {
  if (grabbing) return;
  // Pressing the hotkey again while the popup is open closes it.
  if (isHidden() && win?.isVisible() && win.isFocused()) {
    hidePopup();
    return;
  }
  if (!hasAccessibility(true)) {
    // macOS has just shown its permission prompt
    notice(
      'To grab highlighted text, allow this app in System Settings → Privacy & Security → Accessibility, then try again.',
      'needs Accessibility permission',
    );
    return;
  }
  grabbing = true;
  try {
    // Hidden mode already knows the highlighted text; otherwise (or in apps that don't expose it) copy it.
    const highlighted = isHidden() && detectLang(selection.current) ? selection.current : '';
    if (highlighted) {
      sendIncoming(highlighted, 'hotkey');
      return;
    }
    const grabbed = await grabSelection(helperPath('clipboard-grab'), watcher);
    if (grabbed.status === 'text') sendIncoming(grabbed.text, 'hotkey');
    else if (grabbed.status === 'too-long') notice(`That selection is too long. Select ${MAX_LEN} characters or fewer.`, 'selection too long');
    else if (grabbed.status === 'helper-missing') notice('The selection helper is missing. Reinstall Hanzi Buddy, or rebuild it (see the README).', 'helper missing');
    else notice('No Chinese or English text selected. 没有选中中文或英文。', 'nothing to look up');
  } catch {
    notice(`Could not copy the selection.${IS_MAC ? ' Check the Accessibility permission.' : ''}`, 'could not read selection');
  } finally {
    grabbing = false;
  }
}

let activeHotkey: string | null = null;

/**
 * Switches the global hotkey. The new one is registered before the old one is released, so a hotkey
 * that's taken (or not a valid accelerator) leaves the working one in place.
 */
function setHotkey(hotkey: string): boolean {
  if (hotkey === activeHotkey) return true;
  let ok = false;
  try {
    ok = globalShortcut.register(hotkey, () => void onHotkey());
  } catch {
    // not a valid accelerator (hand-edited settings)
  }
  if (!ok) {
    const fallback = activeHotkey ? `Keeping ${formatHotkey(activeHotkey)}.` : 'Pick another hotkey in the 汉 menu.';
    notice(`${formatHotkey(hotkey)} is used by another app. ${fallback}`, 'hotkey unavailable');
    return false;
  }
  if (activeHotkey) globalShortcut.unregister(activeHotkey);
  activeHotkey = hotkey;
  return true;
}

// ---- translate shortcut (EN→中) -----------------------------------------------------------------

/** Opens EN→中 with its text box focused; pressing it again while it's in front puts it away. */
function onTranslateHotkey(): void {
  if (!win) return;
  if (win.isVisible() && win.isFocused() && currentView === 'translate') {
    dismissTranslate();
    return;
  }
  // The strip has no room for the 文A tab, so typing to translate brings back the card.
  if (settings.get().mode === 'strip') updateSettings({ mode: 'card' });
  if (isHidden()) {
    showPopup();
  } else {
    unhideApp();
    app.focus({ steal: true });
    win.show();
    win.focus();
  }
  sendToRenderer('open-translate');
}

/** Hands focus back to the app you were in. In card mode the card stays on screen. */
function dismissTranslate(): void {
  if (!win) return;
  if (isHidden()) return hidePopup();
  if (!IS_MAC) return win.blur();
  app.hide(); // returns focus to the previous app…
  app.show(); // …and brings the card back without focusing it
}

let translateAccelerator: string | null = null;
function applyTranslateHotkey(hotkey: string): boolean {
  doubleTap.stop();
  if (translateAccelerator) globalShortcut.unregister(translateAccelerator);
  translateAccelerator = null;
  if (hotkey === 'Off') return true;
  const modifier = doubleTapModifier(hotkey);
  if (modifier) {
    if (!hasAccessibility(false)) hasAccessibility(true); // the key watcher needs it too
    doubleTap.start(modifier);
    return true;
  }
  try {
    if (!globalShortcut.register(hotkey, onTranslateHotkey)) return false;
    translateAccelerator = hotkey;
    return true;
  } catch {
    return false;
  }
}

// ---- tray ---------------------------------------------------------------------------------------

/** In hidden mode the menu bar hints at the hotkey whenever Chinese or English text is highlighted. Windows shows an icon, with no text. */
function updateTrayTitle(): void {
  if (!tray || !IS_MAC) return;
  const hint = trayFlash || (isHidden() && selection.current ? hotkeyLabel() : '');
  tray.setTitle(hint ? `汉 ${hint}` : '汉');
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const s = settings.get();
  const hidden = s.mode === 'hidden';
  const layouts: Array<{ mode: AppMode; label: string; sublabel?: string }> = [
    { mode: 'card', label: 'Floating card' },
    { mode: 'strip', label: 'Bottom strip', sublabel: 'A wide bar along the bottom of the screen' },
    { mode: 'hidden', label: 'Hidden', sublabel: `No window — highlight Chinese or English, press ${hotkeyLabel()}` },
  ];
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(hidden ? [{ label: 'Show card', click: () => updateSettings({ mode: 'card' }) }] : []),
      {
        label: 'Learning Chinese (中→EN)',
        sublabel: 'Switches by itself when you copy or highlight Chinese',
        type: 'radio',
        checked: s.direction === 'zh-en',
        click: () => updateSettings({ direction: 'zh-en' }),
      },
      {
        label: '学英语 (EN→中)',
        sublabel: '复制或选中英文时自动切换',
        type: 'radio',
        checked: s.direction === 'en-zh',
        click: () => updateSettings({ direction: 'en-zh' }),
      },
      { type: 'separator' },
      ...layouts.map(({ mode, label, sublabel }) => ({
        label,
        sublabel,
        type: 'radio' as const,
        checked: s.mode === mode,
        click: () => updateSettings({ mode }),
      })),
      { type: 'separator' },
      { label: 'Watch clipboard', type: 'checkbox', checked: s.watchClipboard, enabled: !hidden, click: (i) => updateSettings({ watchClipboard: i.checked }) },
      { label: 'Always on top', type: 'checkbox', checked: s.alwaysOnTop, enabled: !hidden, click: (i) => updateSettings({ alwaysOnTop: i.checked }) },
      { label: 'Tone colors', type: 'checkbox', checked: s.toneColors, click: (i) => updateSettings({ toneColors: i.checked }) },
      {
        label: 'Online translation',
        sublabel: 'Sends looked-up text to Google Translate and MyMemory',
        type: 'checkbox',
        checked: canTranslate(s),
        click: (i) => updateSettings({ onlineTranslation: i.checked, translationNoticeSeen: true }),
      },
      { type: 'separator' },
      {
        label: 'Hotkey',
        submenu: HOTKEY_CHOICES.map((hotkey) => ({
          label: formatHotkey(hotkey),
          type: 'radio' as const,
          checked: hotkey === s.hotkey,
          click: () => updateSettings({ hotkey }),
        })),
      },
      {
        label: 'Translate shortcut (EN→中)',
        sublabel: doubleTapModifier(s.translateHotkey) && !doubleTap.permitted ? 'Needs Accessibility permission' : undefined,
        submenu: TRANSLATE_HOTKEY_CHOICES.map((translateHotkey) => ({
          label: translateHotkeyMenuLabel(translateHotkey),
          type: 'radio' as const,
          checked: translateHotkey === s.translateHotkey,
          click: () => updateSettings({ translateHotkey }),
        })),
      },
      ...(IS_MAC
        ? [{ label: 'Open Accessibility settings…', click: () => void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility') }]
        : []),
      { type: 'separator' },
      { label: 'Quit Hanzi Buddy', click: () => app.quit() },
    ]),
  );
}

function createTray(): void {
  // The menu bar shows 汉 as text; the Windows taskbar needs an icon (tray@2x.png is used on high-resolution screens).
  tray = new Tray(IS_MAC ? nativeImage.createEmpty() : nativeImage.createFromPath(path.join(__dirname, 'tray.png')));
  if (!IS_MAC) tray.on('click', () => tray?.popUpContextMenu()); // Windows only opens it on right-click
  tray.setToolTip('Hanzi Buddy');
  updateTrayTitle();
  rebuildTrayMenu();
}

// ---- IPC ----------------------------------------------------------------------------------------

function registerIpc(): void {
  ipcMain.handle('lookup', (_e, text: string) => (detectLang(text) === 'en' ? getEnglish().lookup(text) : getDict().lookup(text)));
  ipcMain.handle('char-details', (_e, char: string, contextPinyin: string) => getDict().charDetails(char, contextPinyin));
  // net.fetch uses Chromium's network stack.
  const online = (text: string, direction: Direction) =>
    canTranslate(settings.get()) ? translate(text, (url, init) => net.fetch(url, init), direction) : null;
  ipcMain.handle('translate', (_e, text: string) => online(text, 'zh-en'));
  ipcMain.handle('translate:en-zh', (_e, text: string) => online(text, 'en-zh'));
  ipcMain.handle('search-english', (_e, text: string) => getDict().english(text));
  ipcMain.handle('search-chinese', (_e, text: string) => getEnglish().chinese(text));
  ipcMain.handle('speak', (_e, text: string, slow: boolean, voice: Voice) => speak(text, slow, voice));
  ipcMain.handle('copy-text', (_e, text: string) => {
    watcher.markSeen(text);
    return clipboard.writeText(text);
  });

  const store = (lang: Lang) => saved[lang === 'en' ? 'en' : 'zh'];
  ipcMain.handle('saved:list', (_e, lang: Lang) => store(lang).list());
  ipcMain.handle('saved:add', (_e, lang: Lang, item: Pick<SavedItem, 'hanzi' | 'pinyin' | 'translation'>) => store(lang).add(item));
  ipcMain.handle('saved:update', (_e, lang: Lang, id: string, patch: Partial<SavedItem>) => store(lang).update(id, patch));
  ipcMain.handle('saved:remove', (_e, lang: Lang, id: string) => store(lang).remove(id));
  ipcMain.handle('saved:export', async (_e, lang: Lang) => {
    const opts = {
      defaultPath: path.join(app.getPath('downloads'), lang === 'en' ? 'hanzi-buddy-english-words.csv' : 'hanzi-buddy-words.csv'),
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    };
    dialogOpen = true; // don't auto-hide the popup while the save dialog has focus
    try {
      const { canceled, filePath } = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (canceled || !filePath) return null;
      writeFileSync(filePath, '﻿' + store(lang).toCsv()); // BOM so Excel reads UTF-8 Chinese correctly
      return filePath;
    } finally {
      dialogOpen = false;
    }
  });

  ipcMain.on('view', (_e, view: string) => {
    currentView = view;
  });
  ipcMain.handle('translate:dismiss', () => dismissTranslate());
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch: Partial<Settings>) => updateSettings(patch));
  ipcMain.handle('window:hide', () => putAway());
}

// ---- lifecycle ----------------------------------------------------------------------------------

let quitting = false;
app.on('before-quit', () => {
  quitting = true;
});
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  selection?.stop();
  doubleTap?.stop();
});
app.on('second-instance', () => (isHidden() ? showPopup() : win?.show()));
app.on('window-all-closed', () => {
  /* keep running in the menu bar */
});

void app.whenReady().then(() => {
  app.dock?.hide();
  if (!IS_MAC) app.setAppUserModelId('com.hanzibuddy.app'); // so notifications carry the app's name
  const dir = app.getPath('userData');
  settings = new SettingsStore(dir);
  saved = { zh: new SavedStore(dir, 'zh'), en: new SavedStore(dir, 'en') };
  watcher = new ClipboardWatcher((text) => sendIncoming(text, 'clipboard'));
  selection = new SelectionWatcher(helperPath('selection-watcher'), updateTrayTitle);
  doubleTap = new DoubleTapWatcher(helperPath('modifier-tap'), onTranslateHotkey);

  registerIpc();
  win = createWindow();
  win.on('show', rebuildTrayMenu);
  win.on('hide', rebuildTrayMenu);
  createTray();
  setHotkey(settings.get().hotkey);
  if (!applyTranslateHotkey(settings.get().translateHotkey)) {
    notice(`${translateHotkeyLabel(settings.get().translateHotkey)} is used by another app. Pick another translate shortcut in the 汉 menu.`, 'hotkey unavailable');
  }
  if (settings.get().watchClipboard) watcher.start();
  if (isHidden()) selection.start();
  setTimeout(() => {
    getDict(); // warm the dictionaries (~200ms each) after the window is up
    getEnglish();
  }, 50);
});
