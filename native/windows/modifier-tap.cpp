// Windows version of ../modifier-tap.c: reports quick taps of one modifier key. Same output: "tap" when
// it is pressed and released on its own, "cancel" when another key or a click follows soon after.
// It never reports which key was pressed.
//
// It listens through Raw Input, not a keyboard hook, so it can't slow down or block typing.
// Exits when stdin closes (i.e. the parent app quit).
//
// Usage: modifier-tap.exe [option|control|command|shift] [parent pid]   (option = Alt, command = Windows key)
// Build: g++ -O2 -static native/windows/modifier-tap.cpp -o bin/modifier-tap.exe
#include "common.h"
#include <cstdlib>
#include <cstring>

static const ULONGLONG TAP_MAX_MS = 350;
static const ULONGLONG CANCEL_WINDOW_MS = 600;
static const USHORT UNASSIGNED_KEY = 0xE8; // no keyboard has it and no app reacts to it

static USHORT target = VK_CONTROL;
static DWORD parent_pid = ASFW_ANY;
static bool held = false;  // the target is down (Windows repeats key-down while a key is held)
static bool armed = false; // ...and nothing else has happened since
static ULONGLONG down_at = 0, last_tap = 0;

static void interrupt_tap() {
  armed = false;
  if (last_tap && GetTickCount64() - last_tap < CANCEL_WINDOW_MS) write_out("cancel\n");
  last_tap = 0;
}

static bool is_down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }

static bool other_modifier_down() {
  return (target != VK_CONTROL && is_down(VK_CONTROL)) || (target != VK_SHIFT && is_down(VK_SHIFT)) ||
         (target != VK_MENU && is_down(VK_MENU)) || (target != VK_LWIN && (is_down(VK_LWIN) || is_down(VK_RWIN)));
}

/**
 * Windows only lets the process that had the last input bring a window to the front. Sending a key
 * that does nothing makes that us, and then we can pass the right on to the app.
 */
static void let_parent_take_focus() {
  INPUT key[2] = {};
  key[0].type = key[1].type = INPUT_KEYBOARD;
  key[0].ki.wVk = key[1].ki.wVk = UNASSIGNED_KEY;
  key[1].ki.dwFlags = KEYEVENTF_KEYUP;
  SendInput(2, key, sizeof(INPUT));
  AllowSetForegroundWindow(parent_pid);
}

static void on_key(USHORT vk, bool up) {
  if (vk == UNASSIGNED_KEY || vk == 0xFF) return; // ours, or the filler part of a longer key sequence
  if (vk == VK_RWIN) vk = VK_LWIN;
  if (vk != target) {
    if (!up) interrupt_tap();
    return;
  }
  if (!up) {
    if (held) return;
    held = true;
    if (other_modifier_down()) return interrupt_tap();
    armed = true;
    down_at = GetTickCount64();
    return;
  }
  held = false;
  if (!armed) return;
  armed = false;
  ULONGLONG now = GetTickCount64();
  if (now - down_at > TAP_MAX_MS) return;
  if (last_tap && now - last_tap < CANCEL_WINDOW_MS) let_parent_take_focus();
  last_tap = now;
  write_out("tap\n");
}

static LRESULT CALLBACK on_message(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  if (msg == WM_INPUT) {
    RAWINPUT input;
    UINT size = sizeof input;
    if (GetRawInputData((HRAWINPUT)lp, RID_INPUT, &input, &size, sizeof(RAWINPUTHEADER)) != (UINT)-1) {
      if (input.header.dwType == RIM_TYPEKEYBOARD) {
        on_key(input.data.keyboard.VKey, (input.data.keyboard.Flags & RI_KEY_BREAK) != 0);
      } else if (input.header.dwType == RIM_TYPEMOUSE) {
        const USHORT pressed = RI_MOUSE_LEFT_BUTTON_DOWN | RI_MOUSE_RIGHT_BUTTON_DOWN | RI_MOUSE_MIDDLE_BUTTON_DOWN | RI_MOUSE_WHEEL;
        if (input.data.mouse.usButtonFlags & pressed) interrupt_tap(); // Ctrl+click, Ctrl+scroll
      }
    }
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

int main(int argc, char **argv) {
  if (argc > 1) {
    if (!strcmp(argv[1], "option")) target = VK_MENU;
    else if (!strcmp(argv[1], "command")) target = VK_LWIN;
    else if (!strcmp(argv[1], "shift")) target = VK_SHIFT;
    else if (strcmp(argv[1], "control")) return 64;
  }
  if (argc > 2) parent_pid = (DWORD)strtoul(argv[2], NULL, 10);

  WNDCLASSW wc = {};
  wc.lpfnWndProc = on_message;
  wc.hInstance = GetModuleHandleW(NULL);
  wc.lpszClassName = L"HanziBuddyModifierTap";
  RegisterClassW(&wc);
  HWND hwnd = CreateWindowExW(0, wc.lpszClassName, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, NULL, wc.hInstance, NULL);
  if (!hwnd) return 1;
  RAWINPUTDEVICE devices[2] = {
      {0x01, 0x06, RIDEV_INPUTSINK, hwnd}, // keyboards
      {0x01, 0x02, RIDEV_INPUTSINK, hwnd}, // mice
  };
  if (!RegisterRawInputDevices(devices, 2, sizeof(RAWINPUTDEVICE))) return 1;
  CreateThread(NULL, 0, exit_with_parent, NULL, 0, NULL);

  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) DispatchMessageW(&msg);
  return 0;
}
