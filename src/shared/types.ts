export interface CharInfo {
  char: string;
  /** Pinyin with tone marks, empty for non-Chinese characters. */
  pinyin: string;
  /** 1-4 for tones, 0 for neutral tone or non-Chinese. */
  tone: number;
  isHan: boolean;
}

export interface WordInfo {
  hanzi: string;
  /** Syllables with tone marks joined without spaces, e.g. "xǐhuan". */
  pinyin: string;
  chars: CharInfo[];
  /** Dictionary definitions for the reading used in context (empty if unknown or not Chinese). */
  defs: string[];
  isHan: boolean;
}

/** Everything the dictionary knows about one character, for the character details panel. */
export interface CharDetails {
  char: string;
  /** Each reading with its meanings, the one used in context (if known) first. */
  readings: Array<{ pinyin: string; tone: number; defs: string[] }>;
  /** Common-looking words that contain the character (no frequency data, so a best guess). */
  words: Array<{ hanzi: string; pinyin: string; defs: string[] }>;
}

export interface LookupResult {
  text: string;
  /** Whole-phrase pinyin, words separated by spaces: "wǒ xǐhuan xué zhōngwén". */
  pinyin: string;
  words: WordInfo[];
}

export interface SavedItem {
  id: string;
  hanzi: string;
  pinyin: string;
  translation: string;
  note: string;
  addedAt: number;
  reviewCount: number;
  correct: number;
  again: number;
  lastReviewed: number | null;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Settings {
  bounds: Bounds | null;
  watchClipboard: boolean;
  alwaysOnTop: boolean;
  toneColors: boolean;
  hotkey: string;
  /**
   * card: floating card that stays visible and follows the clipboard.
   * strip: the same, as a wide, short bar docked along the bottom of the screen.
   * hidden: no window; highlighted Chinese is watched and the hotkey opens a popup at the cursor.
   */
  mode: AppMode;
  /** Send looked-up text to online translators. Dictionary, pinyin and speech never leave the Mac. */
  onlineTranslation: boolean;
  /** Nothing is sent online until the first-run notice has been answered. */
  translationNoticeSeen: boolean;
  savedSort: SavedSort;
}

export const APP_MODES = ['card', 'strip', 'hidden'] as const;
export type AppMode = (typeof APP_MODES)[number];

export const SAVED_SORTS = ['recent', 'pinyin', 'practice'] as const;
export type SavedSort = (typeof SAVED_SORTS)[number];

/** Text is only sent to online translators once the user has answered the first-run notice. */
export const canTranslate = (s: Settings): boolean => s.onlineTranslation && s.translationNoticeSeen;

export type IncomingSource = 'clipboard' | 'hotkey';

export interface HanziApi {
  lookup(text: string): Promise<LookupResult>;
  charDetails(char: string, contextPinyin: string): Promise<CharDetails>;
  translate(text: string): Promise<string | null>;
  speak(text: string, slow: boolean): Promise<void>;
  copyText(text: string): Promise<void>;

  listSaved(): Promise<SavedItem[]>;
  addSaved(item: Pick<SavedItem, 'hanzi' | 'pinyin' | 'translation'>): Promise<SavedItem>;
  updateSaved(id: string, patch: Partial<SavedItem>): Promise<SavedItem | null>;
  removeSaved(id: string): Promise<void>;
  exportCsv(): Promise<string | null>;

  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  hideWindow(): Promise<void>;

  onIncomingText(cb: (text: string, source: IncomingSource) => void): void;
  onNotice(cb: (message: string) => void): void;
  onSettings(cb: (settings: Settings) => void): void;
}
