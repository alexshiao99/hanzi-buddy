// Starts the packaged app from release/ on a throwaway profile and checks that it really works:
// the window loads, both dictionaries are bundled, and the native helpers are there.
// Usage: npm run smoke   (after npm run dist)
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 9333;
const mac = process.platform === 'darwin';
const dir = mac ? `release/mac${process.arch === 'arm64' ? '-arm64' : ''}/Hanzi Buddy.app/Contents` : 'release/win-unpacked';
const exe = path.resolve(dir, mac ? 'MacOS/Hanzi Buddy' : 'Hanzi Buddy.exe');
const resources = path.resolve(dir, mac ? 'Resources' : 'resources');

const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✔' : '✖'} ${name}${detail ? `: ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

for (const helper of ['selection-watcher', 'modifier-tap', 'clipboard-grab'])
  check(`${helper} is bundled`, existsSync(path.join(resources, 'bin', mac ? helper : `${helper}.exe`)));

// The double-tap shortcut and clipboard watching are off, so this doesn't disturb whoever is using the computer.
const profile = mkdtempSync(path.join(tmpdir(), 'hanzi-smoke-'));
writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ translateHotkey: 'Off', hotkey: 'CommandOrControl+Alt+Shift+F9', watchClipboard: false }));
const app = spawn(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`], { stdio: 'inherit' });
let exited = false;
app.on('exit', () => (exited = true));
app.on('error', (err) => {
  exited = true;
  console.error(err.message);
});

async function findPage() {
  for (let i = 0; i < 60 && !exited; i++) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = pages.find((p) => p.type === 'page' && p.url.endsWith('/renderer/index.html'));
      if (page) return page;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(exited ? 'the app quit during startup' : 'the window never loaded');
}

try {
  const page = await findPage();
  check('the window loads', true);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('could not connect to the window'));
  });
  let id = 0;
  const run = (expression) =>
    new Promise((resolve, reject) => {
      const mine = ++id;
      const timer = setTimeout(() => reject(new Error(`timed out: ${expression}`)), 15_000);
      socket.addEventListener('message', function listen({ data }) {
        const msg = JSON.parse(data);
        if (msg.id !== mine) return;
        clearTimeout(timer);
        socket.removeEventListener('message', listen);
        const { result, exceptionDetails } = msg.result;
        if (exceptionDetails) reject(new Error(exceptionDetails.exception?.description ?? exceptionDetails.text));
        else resolve(result.value);
      });
      socket.send(JSON.stringify({ id: mine, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });

  const zh = await run(`hanzi.lookup('我喜欢学中文')`);
  check('Chinese lookup', zh.pinyin === 'wǒ xǐhuan xué zhōngwén' && zh.words.some((w) => w.defs.length > 0), zh.pinyin);
  const en = await run(`hanzi.lookup('border')`);
  check('English lookup', en.words[0].defs.length > 0, `${en.pinyin} ${en.words[0].defs[0]}`);
  const keys = await run(`[...document.querySelectorAll('#hotkey-hint kbd')].map((k) => k.textContent).join(' ')`);
  check('hotkey label', keys === (mac ? '⌘ ⌥ ⇧ F9' : 'Ctrl Alt Shift F9'), keys);
  if (!mac) console.log('voices:', await run(`speechSynthesis.getVoices().map((v) => v.lang + ' ' + v.name).join(', ')`));
  socket.close();
} catch (err) {
  check('the app runs', false, err.message);
} finally {
  app.kill();
}
process.exit(failures.length ? 1 : 0);
