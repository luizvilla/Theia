// SPDX-License-Identifier: LGPL-2.1-only
// #59: with files open and edited, loading an example leaves no editor with old text, twice in a row; the
// notification's Undo goes back; the picker describes the examples. On a throwaway setup:
//   tools/storyboard-shots/run.sh <port> <setup> tools/storyboard-shots/example-editors-test.mjs <setup>
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup] = process.argv.slice(2);
const app = await connect(port);
await waitForWindow(app);
await sleep(6000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const until = async (read, ok, ms = 15000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const branch = async () => git('branch', '--show-current');
const tabs = () => app.evaluate(`[...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab')].map(t => t.querySelector('.lm-TabBar-tabLabel')?.textContent.trim())`);
const showTab = async name => {
    const at = await app.evaluate(`(() => { const t = [...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab')].find(t => t.querySelector('.lm-TabBar-tabLabel')?.textContent.trim() === ${JSON.stringify(name)});
        if (!t) return null; const r = t.getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 }; })()`);
    if (at) { await app.click(at.x, at.y); await sleep(700); }
    return !!at;
};
/** The first lines shown by the editor in front. */
const shown = () => app.evaluate(`(() => { const e = [...document.querySelectorAll('.monaco-editor')].find(e => e.getClientRects().length && e.closest('#theia-main-content-panel'));
    if (!e) return null; return [...e.querySelectorAll('.view-line')].sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top)).slice(0, 8).map(l => l.textContent.replace(/[\\u00a0]/g, ' ')).join('\\n'); })()`);
const top = async () => { await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36, modifiers: 2 }); await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 }); await sleep(300); };
const focusEditor = async () => { const at = await app.evaluate(`(() => { const e = [...document.querySelectorAll('#theia-main-content-panel .monaco-editor .view-lines')].find(e => e.getClientRects().length); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + 200, y: r.y + 30 }; })()`);
    if (at) { await app.click(at.x, at.y); await sleep(300); await top(); } };
const type = async text => { await focusEditor(); await app.send('Input.insertText', { text }); await sleep(300); };
const openFile = async file => { await app.evaluate(`document.querySelector('[data-file="${file}"]')?.click()`); await sleep(1800); };
/** What the file holds first, as the editor would show it. */
const onDisk = file => fs.readFileSync(path.join(setup, file), 'utf8').split('\n').slice(0, 8).join('\n').trim();
const sameNow = async file => { await focusEditor(); const s = ((await shown()) ?? '').trim(); return s.split('\n').slice(0, 4).map(l => l.trim()).join('|') === onDisk(file).split('\n').slice(0, 4).map(l => l.trim()).join('|') || `editor "${s.slice(0, 80)}" disk "${onDisk(file).slice(0, 80)}"`; };
/** The editor shows the file's text within 10 s (it is read again from disk after the load). */
const same = async file => { let r; for (const until10 = Date.now() + 10000; Date.now() < until10; await sleep(500)) { r = await sameNow(file); if (r === true) { break; } } return r; };
/**
 * Tabs Theia still marks "(Deleted)" although their file is there, once the load has settled (up to 8 s): a
 * checkout deletes and writes files, so the mark may show for a moment; it must not stay (2026-12-03).
 */
const stuckDeleted = async () => {
    const stuck = async () => (await tabs()).filter(t => /\(Deleted\)$/.test(t ?? '')).map(t => t.replace(/\(Deleted\)$/, ''))
        .filter(name => ['main.cpp', 'control.cpp', 'data_objects.cpp', 'app.conf', 'mine.cpp'].includes(name) && fs.existsSync(path.join(setup, 'src', name)));
    return until(stuck, v => v.length === 0, 8000);
};
const loadExample = async (filter, label) => {
    // Type only into an open picker (on a busy machine it opened after the test typed into control.cpp).
    const rowCount = () => app.evaluate(`document.querySelector('.quick-input-widget')?.style.display !== 'none' && document.querySelectorAll('.quick-input-list .monaco-list-row').length`);
    for (let attempt = 0; attempt < 2 && !await rowCount(); attempt++) {
        await chooseMenu(app, 'File', 'Examples', 'Examples of the board…');
        await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });
        await until(rowCount, v => v > 0, 30000);
    }
    check(await rowCount() > 0, 'the picker of examples opens');
    const rows = await app.evaluate(`[...document.querySelectorAll('.quick-input-list .monaco-list-row')].map(r => r.textContent.trim())`);
    await app.evaluate(`document.querySelector('.quick-input-box input')?.focus()`);
    await app.send('Input.insertText', { text: filter });
    await sleep(900);
    const at = await app.evaluate(`(() => { const r = [...document.querySelectorAll('.quick-input-list .monaco-list-row')].find(r => r.textContent.includes(${JSON.stringify(label)})); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.x + 60, y: b.y + 10 }; })()`);
    const before = await branch();
    if (at) { await app.click(at.x, at.y); }
    const now = await until(branch, b => b !== before, 30000);
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    await sleep(4000);
    return { rows, now, before };
};

// On the setup's first branch the files are Core's own template; three are open, one edited and one gone later.
if (!await app.evaluate(`!!document.querySelector('[data-file="src/main.cpp"]')?.getClientRects().length`)) { await app.clickOn('[id="shell-tab-explorer-view-container"]'); await sleep(1500); }
fs.writeFileSync(path.join(setup, 'src', 'mine.cpp'), '// only here\n');
await sleep(2500);
for (const file of ['src/mine.cpp', 'src/main.cpp', 'src/app.conf']) {
    await openFile(file);
    // A double click keeps the tab, as opening a second file would replace a preview.
    await showTab(path.basename(file));
}
await showTab('main.cpp');
await type('// EDITED BEFORE LOADING\n');
const start = await branch();
const first = await loadExample('Buck with PID', 'Buck with PID controlled output voltage');
check((await stuckDeleted()).length === 0, `after the first load, no editor says its file is deleted while it is there (${JSON.stringify(await tabs())})`);
check(first.now.startsWith('buck-voltage-mode'), `the example is loaded (${start} → ${first.now})`);
check(first.rows.some(r => /regulates voltage by comparing/.test(r)), 'the picker says what an example does');
check(git('show', `${start}:src/main.cpp`).startsWith('// EDITED BEFORE LOADING'), 'the edited text is kept on the branch left');
check(!(await tabs()).includes('mine.cpp'), `an editor whose file is gone is closed (${(await tabs()).join(', ')})`);
for (const file of ['main.cpp', 'app.conf']) { if (await showTab(file)) { const ok = await same(`src/${file}`); check(ok === true, `${file} shows the example's text${ok === true ? '' : `: ${ok}`}`); } }
await sleep(4000);
check(git('status', '--porcelain', '--', 'src') === '', 'no editor writes its old text back');
// Again, with the example's own files open and edited.
for (const file of ['src/data_objects.cpp', 'src/control.cpp']) { await openFile(file); }
await type('// EDITED CONTROL\n');
const second = await loadExample('Buck with PID', 'Buck with PID controlled output voltage');
check(second.now !== first.now, `loaded again on ${second.now}`);
check((await stuckDeleted()).length === 0, `no editor says its file is deleted while it is there (${JSON.stringify(await tabs())})`);
for (const file of ['main.cpp', 'control.cpp', 'data_objects.cpp']) { if (await showTab(file)) { const ok = await same(`src/${file}`); check(ok === true, `${file} shows the example's text again${ok === true ? '' : `: ${ok}`}`); } }
check(git('show', `${second.before}:src/control.cpp`).startsWith('// EDITED CONTROL'), 'the edit stays on the branch left');
await sleep(4000);
check(git('status', '--porcelain', '--', 'src') === '', 'and nothing is written back');
// Undo in the notification.
const undone = await app.evaluate(`(() => { const b = [...document.querySelectorAll('.theia-notification-list-item')].reverse().find(i => /is loaded on the branch/.test(i.textContent))?.querySelector('button.theia-button'); if (!b) return false; b.click(); return true; })()`);
check(undone && await until(branch, b => b === second.before) === second.before, `Undo returns to ${second.before}`);
await sleep(3000);
if (await showTab('control.cpp')) { const ok = await same('src/control.cpp'); check(ok === true, `control.cpp shows the edited text again${ok === true ? '' : `: ${ok}`}`); }
fs.writeFileSync('/data/ownstudio/build/fixes/example-editors.png', await app.screenshot());
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
