import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';

// Native helpers. Recompiled only when their source changes. --required (npm run dist) makes a
// failed compile fatal, so a release can't ship without them.
const FRAMEWORK = ['-framework', 'ApplicationServices'];
const HELPERS = {
  darwin: {
    compiler: 'clang',
    needs: 'Xcode Command Line Tools',
    targets: [
      { src: 'native/selection-watcher.c', bin: 'bin/selection-watcher', flags: FRAMEWORK },
      { src: 'native/modifier-tap.c', bin: 'bin/modifier-tap', flags: FRAMEWORK },
      { src: 'native/clipboard-grab.m', bin: 'bin/clipboard-grab', flags: ['-fobjc-arc', '-framework', 'AppKit', ...FRAMEWORK] },
    ],
  },
  win32: {
    compiler: 'g++',
    needs: 'MinGW-w64 (g++) on the PATH',
    targets: [
      { src: 'native/windows/selection-watcher.cpp', bin: 'bin/selection-watcher.exe', flags: ['-static', '-s'], libs: ['-lole32', '-loleaut32'] },
      { src: 'native/windows/modifier-tap.cpp', bin: 'bin/modifier-tap.exe', flags: ['-static', '-s'] },
      { src: 'native/windows/clipboard-grab.cpp', bin: 'bin/clipboard-grab.exe', flags: ['-static', '-s'] },
    ],
  },
};
const { compiler, needs, targets } = HELPERS[process.platform] ?? { targets: [] };
for (const { src, bin, flags, libs = [] } of targets) {
  if (existsSync(bin) && statSync(src).mtimeMs <= statSync(bin).mtimeMs) continue;
  mkdirSync('bin', { recursive: true });
  try {
    execFileSync(compiler, ['-O2', '-Wall', ...flags, src, '-o', bin, ...libs], { stdio: 'inherit' });
    console.log(`compiled ${bin}`);
  } catch {
    console.warn(`⚠ could not compile ${bin} (needs ${needs}); the hotkeys won't work fully`);
    if (process.argv.includes('--required')) process.exit(1);
  }
}

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/renderer', { recursive: true });

const node = { bundle: true, platform: 'node', target: 'node24', format: 'cjs', external: ['electron'], sourcemap: true };

await Promise.all([
  build({ ...node, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.js' }),
  build({ ...node, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/preload.js' }),
  build({ ...node, entryPoints: ['src/main/test-lookup.ts'], outfile: 'dist/test-lookup.js' }),
  build({
    bundle: true,
    platform: 'browser',
    target: 'chrome156',
    format: 'iife',
    sourcemap: true,
    entryPoints: ['src/renderer/app.ts'],
    outfile: 'dist/renderer/app.js',
  }),
]);

cpSync('src/renderer/index.html', 'dist/renderer/index.html');
cpSync('src/renderer/styles.css', 'dist/renderer/styles.css');
for (const icon of ['tray.png', 'tray@2x.png']) cpSync(`build/${icon}`, `dist/${icon}`);
console.log('built → dist/');
