// Windows version of ../selection-watcher.c: watches the text highlighted in the app in front, through
// UI Automation. Same output: one JSON string per line whenever the selection changes, "" for anything
// that isn't Chinese or English (or is a link, too long, or in a password field). Exits when stdin closes.
//
// Build: g++ -O2 -static native/windows/selection-watcher.cpp -o bin/selection-watcher.exe -lole32 -loleaut32
#include "common.h"
#include <objbase.h>
#include <oleauto.h>
#include <uiautomation.h>
#include <cstdio>

static const int MAX_CHARS = 300;
static const DWORD POLL_MS = 300;
/** The focused element is often a link or paragraph inside the document that holds the selection. */
static const int MAX_PARENTS = 12;

static const CLSID CLSID_Automation = {0xff48dba4, 0x60ef, 0x4201, {0xaa, 0x87, 0x54, 0x10, 0x3e, 0xef, 0x59, 0x4e}};
static const IID IID_Automation = {0x30cbe57d, 0xd9d0, 0x452a, {0xab, 0x13, 0x7a, 0xc5, 0xac, 0x48, 0x25, 0xee}};
static const IID IID_TextPattern = {0x32eba289, 0x3583, 0x42c9, {0x9c, 0x59, 0x3b, 0x6d, 0x9a, 0x1e, 0x9b, 0x6a}};
static const PATTERNID TEXT_PATTERN = 10014;

static bool wanted(const std::wstring &s) {
  bool latin = false;
  for (wchar_t c : s) {
    if ((c >= 0x3400 && c <= 0x4DBF) || (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0xF900 && c <= 0xFAFF)) return true;
    if (c >= 0xD840 && c <= 0xD87F) return true; // high surrogates for the CJK extension planes
    if ((c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z')) latin = true;
  }
  return latin && s.find(L"://") == std::wstring::npos;
}

static std::wstring trim(const std::wstring &s) {
  const wchar_t *space = L" \t\r\n\u00A0\u3000";
  size_t a = s.find_first_not_of(space);
  return a == std::wstring::npos ? L"" : s.substr(a, s.find_last_not_of(space) - a + 1);
}

/** Reads the selection of `el`. Returns false if it has no text pattern, so its parent should be tried. */
static bool read_selection(IUIAutomationElement *el, std::wstring &out) {
  IUnknown *unknown = NULL;
  if (FAILED(el->GetCurrentPattern(TEXT_PATTERN, &unknown)) || !unknown) return false;
  IUIAutomationTextPattern *pattern = NULL;
  unknown->QueryInterface(IID_TextPattern, (void **)&pattern);
  unknown->Release();
  if (!pattern) return false;
  IUIAutomationTextRangeArray *ranges = NULL;
  if (SUCCEEDED(pattern->GetSelection(&ranges)) && ranges) {
    int count = 0;
    ranges->get_Length(&count);
    IUIAutomationTextRange *range = NULL;
    if (count > 0 && SUCCEEDED(ranges->GetElement(0, &range)) && range) {
      BSTR text = NULL;
      // Read past the limit, so a long selection is seen as too long and not cut short.
      if (SUCCEEDED(range->GetText(MAX_CHARS * 2, &text)) && text) {
        out.assign(text, SysStringLen(text));
        SysFreeString(text);
      }
      range->Release();
    }
    ranges->Release();
  }
  pattern->Release();
  return true;
}

static std::wstring current_selection(IUIAutomation *automation, IUIAutomationTreeWalker *walker) {
  IUIAutomationElement *el = NULL;
  if (FAILED(automation->GetFocusedElement(&el)) || !el) return L"";
  std::wstring text;
  BOOL password = FALSE;
  if (FAILED(el->get_CurrentIsPassword(&password)) || password) {
    el->Release();
    return L"";
  }
  for (int i = 0; el && i < MAX_PARENTS; i++) {
    if (read_selection(el, text)) break;
    IUIAutomationElement *parent = NULL;
    walker->GetParentElement(el, &parent);
    el->Release();
    el = parent;
  }
  if (el) el->Release();
  text = trim(text);
  return text.size() <= (size_t)MAX_CHARS && wanted(text) ? text : L"";
}

static void emit(const std::wstring &s) {
  std::string out = "\"";
  for (char c : to_utf8(s)) {
    unsigned char u = (unsigned char)c;
    if (c == '"' || c == '\\') (out += '\\') += c;
    else if (u < 0x20) {
      char esc[8];
      snprintf(esc, sizeof esc, "\\u%04x", u);
      out += esc;
    } else out += c;
  }
  write_out(out + "\"\n");
}

int main() {
  CreateThread(NULL, 0, exit_with_parent, NULL, 0, NULL);
  if (FAILED(CoInitializeEx(NULL, COINIT_MULTITHREADED))) return 1;
  IUIAutomation *automation = NULL;
  if (FAILED(CoCreateInstance(CLSID_Automation, NULL, CLSCTX_INPROC_SERVER, IID_Automation, (void **)&automation))) return 1;
  IUIAutomationTreeWalker *walker = NULL;
  if (FAILED(automation->get_ControlViewWalker(&walker)) || !walker) return 1;
  std::wstring last;
  for (;;) {
    std::wstring now = current_selection(automation, walker);
    if (now != last) emit(now);
    last = now;
    Sleep(POLL_MS);
  }
}
