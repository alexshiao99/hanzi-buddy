// Windows version of ../clipboard-grab.m: copies the selection in the app in front and prints it as
// UTF-8, leaving the clipboard as it was. If the app copies nothing, the clipboard is never changed.
// Exits 0 either way; empty output means nothing was copied.
//
// Build: g++ -O2 -static native/windows/clipboard-grab.cpp -o bin/clipboard-grab.exe
#include "common.h"
#include <cstring>
#include <vector>

static const size_t MAX_CHARS = 4096; // well past the app's lookup limit, so it can tell "too long" from "nothing"
static const DWORD TIMEOUT_MS = 600;
static const DWORD POLL_MS = 20;

struct Item {
  UINT format;
  std::vector<char> data;
};

/** Another app may have the clipboard open for a moment. */
static bool open_clipboard(HWND owner) {
  for (int i = 0; i < 25; i++) {
    if (OpenClipboard(owner)) return true;
    Sleep(10);
  }
  return false;
}

/** These hold drawing handles, not memory. Windows rebuilds bitmaps from CF_DIB, which is kept. */
static bool is_handle_format(UINT f) {
  return f == CF_BITMAP || f == CF_PALETTE || f == CF_METAFILEPICT || f == CF_ENHMETAFILE || f == CF_OWNERDISPLAY ||
         f == CF_DSPBITMAP || f == CF_DSPMETAFILEPICT || f == CF_DSPENHMETAFILE || (f >= CF_GDIOBJFIRST && f <= CF_GDIOBJLAST);
}

static bool snapshot(HWND owner, std::vector<Item> &items) {
  if (!open_clipboard(owner)) return false;
  for (UINT f = EnumClipboardFormats(0); f; f = EnumClipboardFormats(f)) {
    if (is_handle_format(f)) continue;
    HANDLE handle = GetClipboardData(f);
    const char *data = handle ? (const char *)GlobalLock(handle) : NULL;
    if (!data) continue;
    items.push_back({f, std::vector<char>(data, data + GlobalSize(handle))});
    GlobalUnlock(handle);
  }
  CloseClipboard();
  return true;
}

static std::wstring take_text_and_restore(HWND owner, const std::vector<Item> &items) {
  std::wstring text;
  if (!open_clipboard(owner)) return text;
  HANDLE handle = GetClipboardData(CF_UNICODETEXT);
  if (const wchar_t *data = handle ? (const wchar_t *)GlobalLock(handle) : NULL) {
    text.assign(data, wcsnlen(data, GlobalSize(handle) / sizeof(wchar_t)));
    GlobalUnlock(handle);
  }
  EmptyClipboard();
  for (const Item &item : items) {
    HGLOBAL mem = GlobalAlloc(GMEM_MOVEABLE, item.data.size());
    if (!mem) continue;
    if (void *to = GlobalLock(mem)) {
      memcpy(to, item.data.data(), item.data.size());
      GlobalUnlock(mem);
    }
    if (!SetClipboardData(item.format, mem)) GlobalFree(mem);
  }
  CloseClipboard();
  return text;
}

/** In a terminal, Ctrl+C with nothing selected would stop the running program. Ctrl+Insert only copies. */
static bool terminal_in_front() {
  wchar_t name[128] = L"";
  GetClassNameW(GetForegroundWindow(), name, 128);
  return !wcscmp(name, L"ConsoleWindowClass") || !wcscmp(name, L"CASCADIA_HOSTING_WINDOW_CLASS") || !wcscmp(name, L"mintty");
}

static void press_copy() {
  std::vector<INPUT> keys;
  auto key = [&](WORD vk, bool up, DWORD flags = 0) {
    INPUT i = {};
    i.type = INPUT_KEYBOARD;
    i.ki.wVk = vk;
    i.ki.wScan = (WORD)MapVirtualKeyW(vk, MAPVK_VK_TO_VSC);
    i.ki.dwFlags = flags | (up ? KEYEVENTF_KEYUP : 0);
    keys.push_back(i);
  };
  bool terminal = terminal_in_front();
  WORD copy = terminal ? VK_INSERT : 'C';
  DWORD flags = terminal ? KEYEVENTF_EXTENDEDKEY : 0;
  // Ctrl goes down first, so letting go of a held Alt or Windows key doesn't open a menu. Then release
  // whatever is still held from the hotkey, which would turn this into Ctrl+Shift+C.
  key(VK_CONTROL, false);
  for (WORD vk : {VK_LSHIFT, VK_RSHIFT, VK_LMENU, VK_RMENU, VK_LWIN, VK_RWIN})
    if (GetAsyncKeyState(vk) & 0x8000) key(vk, true, vk == VK_RMENU || vk == VK_LWIN || vk == VK_RWIN ? KEYEVENTF_EXTENDEDKEY : 0);
  key(copy, false, flags);
  key(copy, true, flags);
  key(VK_CONTROL, true);
  SendInput((UINT)keys.size(), keys.data(), sizeof(INPUT));
}

int main() {
  // Windows only accepts clipboard data from a process that opened it with a window.
  HWND owner = CreateWindowExW(0, L"STATIC", L"", 0, 0, 0, 0, 0, HWND_MESSAGE, NULL, GetModuleHandleW(NULL), NULL);
  std::vector<Item> saved;
  if (!owner || !snapshot(owner, saved)) return 1; // never copy over a clipboard we couldn't save

  DWORD before = GetClipboardSequenceNumber();
  press_copy();
  for (DWORD waited = 0; GetClipboardSequenceNumber() == before && waited < TIMEOUT_MS; waited += POLL_MS) Sleep(POLL_MS);
  if (GetClipboardSequenceNumber() == before) return 0;
  Sleep(POLL_MS * 2); // apps add formats in several steps; let them finish before restoring

  std::wstring text = take_text_and_restore(owner, saved);
  if (text.size() > MAX_CHARS) {
    size_t cut = MAX_CHARS;
    if (text[cut - 1] >= 0xD800 && text[cut - 1] <= 0xDBFF) cut--; // don't split a surrogate pair
    text.resize(cut);
  }
  write_out(to_utf8(text));
  return 0;
}
