// Draws the app icon and the Windows taskbar icons from build/icon.html. Run it with Electron:
// npx electron scripts/draw-icons.mjs
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';

app.dock?.hide();
app.on('window-all-closed', () => {}); // don't quit between icons
// Not a top-level await: Electron only becomes ready once this file has finished loading.
app.whenReady().then(async () => {
  for (const [file, kind, size] of [['icon.png', 'app', 1024], ['tray.png', 'tray', 16], ['tray@2x.png', 'tray', 32]]) {
    // Drawn large, then scaled down, because windows can't be as small as a taskbar icon.
    const win = new BrowserWindow({ width: 512, height: 512, useContentSize: true, show: false, frame: false, transparent: true });
    await win.loadFile(path.resolve('build/icon.html'), { hash: kind });
    await new Promise((r) => setTimeout(r, 500));
    const image = await win.webContents.capturePage();
    writeFileSync(`build/${file}`, image.resize({ width: size, height: size, quality: 'best' }).toPNG());
    win.destroy();
  }
  app.exit(0);
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
