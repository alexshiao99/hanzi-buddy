import { IS_MAC } from './platform';

export const DEFAULT_HOTKEY = 'CommandOrControl+Shift+Y';

export const HOTKEY_CHOICES = [
  DEFAULT_HOTKEY,
  'CommandOrControl+Alt+Y',
  // On Windows these two are the same keys as the first two.
  ...(IS_MAC ? ['Control+Shift+Y', 'Control+Alt+Y'] : []),
  'CommandOrControl+Shift+H',
];

/** "CommandOrControl+Shift+Y" → ["⌘", "⇧", "Y"], or ["Ctrl", "Shift", "Y"] on Windows. */
export const hotkeyKeys = (hotkey: string, mac = IS_MAC): string[] => {
  const names: Record<string, string> = mac
    ? { CommandOrControl: '⌘', Control: '⌃', Shift: '⇧', Alt: '⌥' }
    : { CommandOrControl: 'Ctrl', Control: 'Ctrl' };
  return hotkey.split('+').map((key) => names[key] ?? key);
};

/** "CommandOrControl+Shift+Y" → "⌘⇧Y", or "Ctrl+Shift+Y" on Windows. */
export const hotkeyLabel = (hotkey: string, mac = IS_MAC): string => hotkeyKeys(hotkey, mac).join(mac ? '' : '+');

/**
 * The shortcut that opens EN→中 with the text box focused. "Double…" values are double taps of a
 * modifier key, watched by the modifier-tap helper; anything else is an Electron accelerator.
 */
// Double-tap ⌥ isn't offered: Claude's quick-chat box already uses it.
export const TRANSLATE_HOTKEY_CHOICES = ['DoubleControl', 'DoubleShift', 'CommandOrControl+Shift+E', 'Off'];

const DOUBLE_TAPS: Record<string, { modifier: 'option' | 'control' | 'command' | 'shift'; label: string }> = {
  DoubleOption: { modifier: 'option', label: '⌥⌥' },
  DoubleControl: { modifier: 'control', label: '⌃⌃' },
  DoubleCommand: { modifier: 'command', label: '⌘⌘' },
  DoubleShift: { modifier: 'shift', label: '⇧⇧' },
};

export const doubleTapModifier = (hotkey: string) => DOUBLE_TAPS[hotkey]?.modifier ?? null;

const WINDOWS_NAMES = { option: 'Alt', control: 'Ctrl', command: 'Windows key', shift: 'Shift' };

/** "DoubleOption" → "⌥⌥" ("Alt, Alt" on Windows), "Off" → "Off", accelerators as hotkeyLabel. */
export const translateHotkeyLabel = (hotkey: string, mac = IS_MAC): string => {
  const tap = DOUBLE_TAPS[hotkey];
  if (tap) return mac ? tap.label : `${WINDOWS_NAMES[tap.modifier]}, ${WINDOWS_NAMES[tap.modifier]}`;
  return hotkey === 'Off' ? 'Off' : hotkeyLabel(hotkey, mac);
};

/** Menu wording: "Double-tap ⌥ Option", or "Double-tap Alt" on Windows. */
export const translateHotkeyMenuLabel = (hotkey: string, mac = IS_MAC): string => {
  const names: Record<string, string> = !mac ? WINDOWS_NAMES : { option: '⌥ Option', control: '⌃ Control', command: '⌘ Command', shift: '⇧ Shift' };
  const modifier = doubleTapModifier(hotkey);
  return modifier ? `Double-tap ${names[modifier]}` : translateHotkeyLabel(hotkey, mac);
};
