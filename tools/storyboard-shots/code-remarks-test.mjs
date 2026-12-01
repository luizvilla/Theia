// SPDX-License-Identifier: LGPL-2.1-only
// #62: the Code workbench's remarks of the trial, one check each. On a throwaway built setup, with a
// PlatformIO that fails with one error:
//   OWNSTUDIO_PIO=$PWD/tools/storyboard-shots/failing-pio.mjs tools/storyboard-shots/run.sh <port> <setup> \
//     tools/storyboard-shots/code-remarks-test.mjs <setup>
import * as fs from 'node:fs';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup] = process.argv.slice(2);
const shots = process.env.SHOTS ?? '/data/ownstudio/build/fixes';
const app = await connect(port);
await waitForWindow(app);
await sleep(6000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const until = async (read, ok, ms = 8000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => fs.writeFileSync(`${shots}/${name}.png`, await app.screenshot());
const CTRL = 2, ALT = 1;
const key = async (k, modifiers = 0) => {
    const vk = { Enter: 13, Escape: 27, F12: 123, ' ': 32, Backspace: 8 }[k] ?? k.toUpperCase().charCodeAt(0);
    for (const type of ['keyDown', 'keyUp']) { await app.send('Input.dispatchKeyEvent', { type, key: k, code: k === ' ' ? 'Space' : k.length === 1 ? `Key${k.toUpperCase()}` : k, modifiers, windowsVirtualKeyCode: vk }); }
    await sleep(300);
};
const at = sel => app.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
const click = async sel => { const p = await at(sel); if (!p) { return false; } await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }); await sleep(200); await app.click(p.x, p.y); await sleep(800); return true; };
const tabs = () => app.evaluate(`[...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab .lm-TabBar-tabLabel')].map(t => t.textContent.trim())`);
const active = () => app.evaluate(`document.querySelector('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel')?.textContent.trim() ?? ''`);
const focusEditor = async () => { const p = await app.evaluate(`(() => { const e = [...document.querySelectorAll('#theia-main-content-panel .monaco-editor .view-lines')].find(e => e.getClientRects().length); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + 250, y: r.y + 30 }; })()`); if (p) { await app.click(p.x, p.y); await sleep(400); } };
const goTo = async where => { await app.send('Emulation.setFocusEmulationEnabled', { enabled: true }); await key('g', CTRL); await sleep(700); await app.send('Input.insertText', { text: where }); await sleep(400); await key('Enter'); await sleep(700); await app.send('Emulation.setFocusEmulationEnabled', { enabled: false }); };
if (await app.evaluate('document.body.dataset.ownstudioWorkbench') !== 'code') { await click('[id="shell-tab-explorer-view-container"]'); await sleep(1200); }

// 1. Show all files and back, in the same place.
const link = () => app.evaluate(`document.querySelector('.ownstudio-show-all')?.textContent.trim() ?? ''`);
const tree = () => app.evaluate(`!!document.getElementById('files')?.getClientRects().length && document.getElementById('files').clientHeight > 40`);
check(await link() === 'Show all files' && !await tree(), 'Setup files offers Show all files');
for (let i = 0; i < 2; i++) {
    await click('.ownstudio-show-all');
    check(await until(tree, v => v) && await link() === 'Show fewer files', 'all files show, and the same link says Show fewer files');
    if (i === 0) { await shot('files-all'); }
    await click('.ownstudio-show-all');
    check(!await until(tree, v => !v) && await link() === 'Show all files', 'Show fewer files goes back');
}
await shot('files-fewer');

// 2. Every type of file is coloured (opened by its path with Ctrl+P).
const files = ['src/main.cpp', 'src/data_objects.h', 'src/app.conf', 'src/app.ini', 'src/app.overlay', 'ownstudio/plant/twist_buck.pulsim', 'ownstudio/setup.yaml',
    'ownstudio/design/control_loop.py', 'platformio.ini', 'README.md', 'zephyr/CMakeLists.txt', 'zephyr/boards/owntech/spin/spin.dts', 'zephyr/prj.conf', 'AGENTS.md', '.gitignore',
    'compile_commands.json', 'zephyr/boards/owntech/spin/Kconfig.spin', 'zephyr/boards/owntech/spin/spin_defconfig', '.clangd'];
const mono = [], skipped = [];
const COLOURS = name => `(() => { const e = [...document.querySelectorAll('#theia-main-content-panel .monaco-editor')].find(e => e.getClientRects().length); if (!e || document.querySelector('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel')?.textContent.trim() !== ${JSON.stringify(name)}) return 0;
        return new Set([...e.querySelectorAll('.view-line span span')].map(s => getComputedStyle(s).color)).size; })()`;
for (const file of files) {
    if (!fs.existsSync(`${setup}/${file}`)) { console.log(`     (no ${file} in this setup)`); continue; }
    // Opened through the app's own opener, as the file tree does.
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await key('p', CTRL);
    await sleep(500);
    await app.send('Input.insertText', { text: file });
    const name = file.split('/').pop();
    const row = await until(() => app.evaluate(`(() => { const dir = ${JSON.stringify(file.split('/').slice(0, -1).join('/'))};
        const r = [...document.querySelectorAll('.quick-input-list .monaco-list-row')].find(r => r.textContent.includes(${JSON.stringify(name)}) && (!dir || r.textContent.includes(dir)));
        if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.x + 80, y: b.y + b.height / 2 }; })()`), v => v, 5000);
    if (row) { await app.click(row.x, row.y); } else { await key('Escape'); skipped.push(file); await app.send('Emulation.setFocusEmulationEnabled', { enabled: false }); continue; }
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    const colours = await until(() => app.evaluate(`(() => { const e = [...document.querySelectorAll('#theia-main-content-panel .monaco-editor')].find(e => e.getClientRects().length); if (!e || document.querySelector('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel')?.textContent.trim() !== ${JSON.stringify(name)}) return 0;
        return new Set([...e.querySelectorAll('.view-line span span')].map(s => getComputedStyle(s).color)).size; })()`), v => v > 1, 7000);
    if (!(colours > 1)) { mono.push(`${file} (${await active()}, ${colours})`); }
}
check(!mono.length, `every file type is coloured${mono.length ? `; not: ${mono.join(', ')}` : ` (${files.length - skipped.length} files; not opened this way: ${skipped.join(', ')})`}`);
check((await tabs()).length >= 10, `each file has its own tab (${(await tabs()).length})`);

// 3. Build (Ctrl+Alt+B) fails; Ctrl+click on the error opens the line.
await focusEditor();
await key('b', CTRL | ALT);
const out = () => app.evaluate(`document.getElementById('outputView')?.innerText.replace(/\\u00a0/g, ' ') ?? ''`);
check(/nothing_here/.test(await until(out, t => /nothing_here/.test(t), 15000)), 'Ctrl+Alt+B builds');
await sleep(2500);
const line = fs.readFileSync(`${setup}/src/main.cpp`, 'utf8').split('\n').findIndex(l => /suspendBackgroundMs\(/.test(l)) + 1;
const followError = async (named = 'src/main.cpp') => {
const place = await app.evaluate(`(() => { const line = [...document.querySelectorAll('#outputView .view-line')].find(l => l.textContent.replace(/\\u00a0/g, ' ').startsWith(${JSON.stringify(named + ':')})); if (!line) return null;
    const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.textContent.indexOf('/'); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 4); const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; } } return null; })()`);
if (place) {
    await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, modifiers: CTRL });
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: place.x, y: place.y, modifiers: CTRL });
    await sleep(800);
    for (const type of ['mousePressed', 'mouseReleased']) { await app.send('Input.dispatchMouseEvent', { type, x: place.x, y: place.y, button: 'left', clickCount: 1, modifiers: CTRL }); }
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17 });
}
await sleep(900);
};
await followError();
const where = await until(() => app.evaluate(`[...document.querySelectorAll('#theia-statusBar .element')].map(e => e.textContent.trim()).find(t => /^Ln /.test(t)) ?? ''`), t => t.includes(`Ln ${line},`));
check(await active() === 'main.cpp' && where.includes(`Ln ${line},`), `Ctrl+click on the error opens main.cpp at line ${line} (${await active()}, ${where})`);
await shot('build-error');
for (const file of ['zephyr/CMakeLists.txt', 'zephyr/boards/owntech/spin/spin.dts', 'zephyr/prj.conf']) {
    await followError(file);
    const name = file.split('/').pop();
    const colours = await until(() => app.evaluate(COLOURS(name)), v => v > 1, 7000);
    check(colours > 1, `${file}, which Ctrl+P does not offer, opens coloured from its link (${await active()}, ${colours})`);
}
await key('l', CTRL | ALT);
check(/clean/i.test(await until(out, t => /target clean/.test(t), 8000)), 'Ctrl+Alt+L cleans');

// 4. Definition in its own tab. 5. Completion as the hover. 6. No hints. 8. No "clangd: idle".
await sleep(20000);
const before = await tabs();
await followError();
check(!await app.evaluate(`[...document.querySelectorAll('.view-line')].some(l => /duration_ms:/.test(l.textContent))`), 'no hint is drawn into the code');
const status = () => app.evaluate(`[...document.querySelectorAll('#theia-statusBar .element')].map(e => e.textContent.trim()).filter(Boolean).join(' · ')`);
const idle = [];
for (let i = 0; i < 8; i++) { const s = await status(); if (/clangd: idle/.test(s)) { idle.push(s); } await sleep(500); }
check(!idle.length, `the status bar does not say clangd: idle ${idle[0] ?? ''}`);
await key('F12');
await until(active, t => t !== 'main.cpp', 10000);
check(await active() !== 'main.cpp' && (await tabs()).includes('main.cpp') && (await tabs()).length > before.length, `the definition opens its own tab (${await active()}), main.cpp stays`);
await followError();
await key(' ', CTRL);
let docs = '';
for (let i = 0; i < 6 && !/Brief/.test(docs); i++) {
    await sleep(1500);
    docs = await app.evaluate(`(() => { const d = document.querySelector('.suggest-details'); return d && d.getClientRects().length ? d.innerText : ''; })()`);
    if (!docs) { await key(' ', CTRL); }
}
check(/Brief/.test(docs) && !/@brief/.test(docs), `completion shows the hover's sections ("${docs.replace(/\s+/g, ' ').slice(0, 120)}")`);
await shot('completion');
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
