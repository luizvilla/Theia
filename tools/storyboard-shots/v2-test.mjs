// SPDX-License-Identifier: LGPL-2.1-only
// V2 (#70, frames 19, 21): the small things.
//   tools/storyboard-shots/run.sh <port> <setup> v2-test.mjs <setup> [shots dir]
// 1. Examples of the board lists only the examples board.yaml names as supported.
// 2. Apply writes one dated comment above the gains: a second Apply replaces it (never two), a comment of the user's
//    stays; the sheet says the line is Apply's, and "out of date" after a hand edit of the gains.
// 3. An empty editor area shows OwnTech's logomark; an open file covers it.
// 4. Source Control opens from its icon in the status bar, just left of Git Graph; a commit made there becomes a
//    "your own commit" dot on the timeline, labelled with its message.
// Never switches power on.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(5000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const waitFor = async (expression, timeout = 15000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) {
        const value = await app.evaluate(expression).catch(() => undefined);
        if (value) { return value; }
    }
    return undefined;
};
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const key = async (k, code, vk, modifiers = 0) => {
    await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const control = path.join(setup, 'src/control.cpp');
const sheetFile = path.join(setup, 'ownstudio/design/control_loop.py');
const isApply = line => line.trimStart().startsWith('// OwnStudio Apply');

// --- 1. supported examples only --------------------------------------------------------------------------
// board.yaml: `examples:` then one `  - PATH` line per supported example.
const supported = (fs.readFileSync(path.join(root, 'boards/twist/board.yaml'), 'utf8').match(/^examples:\s*\n((?:\s+-\s+.*\n)+)/m)?.[1] ?? '')
    .split('\n').map(s => s.replace(/^\s+-\s+/, '').replace(/\s+#.*/, '').trim()).filter(Boolean);
await chooseMenu(app, 'File', 'Examples', 'Examples of the board…');
const rows = await (async () => {
    for (const end = Date.now() + 15000; Date.now() < end; await sleep(250)) {
        const r = await app.evaluate(`[...document.querySelectorAll('.quick-input-list .monaco-list-row')].map(r => r.textContent.trim())`);
        if (r.length) { return r; }
    }
    return [];
})();
const placeholder = await app.evaluate(`document.querySelector('.quick-input-box input')?.placeholder ?? ''`);
await shot('v2-examples.png');
await key('Escape', 'Escape', 27);
check(supported.length > 0 && rows.length === supported.length, `the picker lists the ${supported.length} supported example(s): ${JSON.stringify(rows.map(r => r.slice(0, 60)))}`);
check(/work in OwnStudio/.test(placeholder), `and says why: "${placeholder}"`);

// --- 2. the Apply comment ------------------------------------------------------------------------------------
// A setup made before V2 has the board's older sheet: give it today's, as a new setup has it.
fs.copyFileSync(path.join(root, 'boards/twist/design/control_loop.py'), sheetFile);
const mine = '    // my own note on the gains, kept by Apply';
fs.writeFileSync(control, fs.readFileSync(control, 'utf8').replace(/^(\s*static const float kp\s*=)/m, `${mine}\n$1`));
git('add', '-A');
git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'test: the board\'s V2 sheet and a note of mine');
await app.clickOn('[id="shell-tab-ownstudio.left.design"]');
await waitFor(`!!document.querySelector('.ownstudio-sheet-item[data-sheet="control_loop"]')`);
await app.clickOn('.ownstudio-sheet-item[data-sheet="control_loop"]');
check(await waitFor(`!!document.querySelector('[data-sheet="control_loop"] [data-result="crossover"]')`, 20000), 'the Control loop sheet is open');
check(!await app.evaluate(`!!document.querySelector('[data-apply-comment]')`), 'before any Apply, the sheet names no Apply comment');
const apply = async kp => {
    const before = fs.readFileSync(control, 'utf8');
    await app.evaluate(`(() => { const i = document.querySelector('[data-field="kp"] input.ownstudio-number'); i.focus(); i.select(); })()`);
    await app.send('Input.insertText', { text: String(kp) });
    await key('Enter', 'Enter', 13);
    await waitFor(`document.querySelector('[data-action="apply"]')?.disabled === false`);
    await app.clickOn('[data-action="apply"]');
    for (const end = Date.now() + 15000; Date.now() < end && fs.readFileSync(control, 'utf8') === before; await sleep(200)) { /* wait */ }
    await waitFor(`document.querySelector('[data-action="apply"]')?.disabled === true`);
    return fs.readFileSync(control, 'utf8');
};
for (const kp of [0.0005, 0.0003]) {
    const text = await apply(kp);
    const lines = text.split('\n'), at = lines.findIndex(isApply), applied = lines.filter(isApply);
    check(applied.length === 1 && new RegExp(`Kp ${kp}, Ti `).test(applied[0]) && /\d{4}-\d\d-\d\d/.test(applied[0]),
        `Apply Kp ${kp}: one dated comment line: ${JSON.stringify(applied)}`);
    check(/static const float kp\s*=\s*0?\.000[35]/.test(lines[at + 1] ?? ''), `  just above the kp line (${(lines[at + 1] ?? '').trim()})`);
    check(lines.includes(mine) && lines.filter(l => l === mine).length === 1, '  the user\'s own comment is kept, once');
}
check(await waitFor(`document.querySelector('[data-apply-comment]')?.dataset.applyComment === 'current'`), 'the sheet says the line is Apply\'s and the next Apply replaces it');
await app.evaluate(`document.querySelector('[data-apply-comment]')?.scrollIntoView({ block: 'center' }); true`);
await shot('v2-apply-comment.png');
// A hand edit of the gains: the comment no longer tells the truth, and the sheet says so.
fs.writeFileSync(control, fs.readFileSync(control, 'utf8').replace(/(static const float kp\s*=\s*)[-+0-9.eE]+F?;/, '$10.00025F;'));
await sleep(1500);
await app.clickOn('.ownstudio-sheet-item[data-sheet="output_filter"]');
await sleep(800);
await app.clickOn('.ownstudio-sheet-item[data-sheet="control_loop"]');
check(await waitFor(`document.querySelector('[data-apply-comment]')?.dataset.applyComment === 'out of date'`, 20000), 'after a hand edit the sheet warns the comment is out of date');
await app.evaluate(`document.querySelector('[data-apply-comment]')?.scrollIntoView({ block: 'center' }); true`);
await shot('v2-apply-comment-out-of-date.png');

// --- 3. the logo in an empty editor area ---------------------------------------------------------------------
const logo = `(() => { const p = document.getElementById('theia-main-content-panel'); const s = p && getComputedStyle(p, '::before');
    return s && s.content !== 'none' && (s.maskImage || s.webkitMaskImage || '').startsWith('url(') && s.opacity; })()`;
// The Design and Lab views leave the editor area in the Code workbench; there, close every file.
await app.clickOn('[id="shell-tab-explorer-view-container"]');
await sleep(1500);
for (let i = 0; i < 30 && await app.evaluate(`!!document.querySelector('#theia-main-content-panel .lm-TabBar-tab')`); i++) {
    const at = await app.evaluate(`(() => { const t = document.querySelector('#theia-main-content-panel .lm-TabBar-tab'); const r = t?.getBoundingClientRect();
        const c = t?.querySelector('.lm-TabBar-tabCloseIcon')?.getBoundingClientRect(); return r && { tx: r.x + 10, ty: r.y + r.height / 2, c: c && { x: c.x + c.width / 2, y: c.y + c.height / 2 } }; })()`);
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.tx, y: at.ty });
    await sleep(150);
    const c = at.c ?? await app.evaluate(`(() => { const c = document.querySelector('#theia-main-content-panel .lm-TabBar-tab .lm-TabBar-tabCloseIcon')?.getBoundingClientRect(); return c && { x: c.x + c.width / 2, y: c.y + c.height / 2 }; })()`);
    if (c) { await app.click(c.x, c.y); }
    await sleep(400);
    // A dirty editor asks whether to save; this test does not keep its changes.
    await app.evaluate(`(() => { const b = [...document.querySelectorAll('.dialogControl button')].find(b => /Don.t Save/.test(b.textContent)); b?.click(); })()`);
}
check(!await app.evaluate(`!!document.querySelector('#theia-main-content-panel .lm-TabBar-tab')`), 'every editor is closed');
check(await waitFor(logo, 5000), 'the empty editor area shows the OwnTech logomark');
await shot('v2-empty-editor-logo.png');
await app.evaluate(`document.querySelector('[data-file="src/main.cpp"]')?.click()`);
check(await waitFor(`!(${logo})`, 8000), 'an open file covers it');

// --- 4. Source Control, from the status bar ------------------------------------------------------------------
const bar = await app.evaluate(`(() => { const items = [...document.querySelectorAll('#theia-statusBar .area.left .element')];
    const at = items.findIndex(e => e.classList.contains('ownstudio-status-scm'));
    return { at, next: items[at + 1]?.textContent.trim() ?? '', count: items.length }; })()`);
check(bar.at >= 0, 'the status bar has the Source Control icon');
check(/Git Graph/.test(bar.next), `  just left of Git Graph (next: "${bar.next}")`);
await app.clickOn('#theia-statusBar .ownstudio-status-scm');
check(await waitFor(`!!document.querySelector('#scm-view-container, .theia-scm')?.getClientRects().length`), 'it opens the Source Control view');
const changed = await waitFor(`[...document.querySelectorAll('.theia-scm .theia-scm-inline-actions-container, .theia-scm .scmItem, .theia-scm-resource')].length`, 20000);
check(changed, 'which lists the hand edit of control.cpp');
await shot('v2-source-control.png');
const message = 'Kp 0.00025 by hand, after the bench';
const input = await waitFor(`(() => { const e = document.querySelector('.theia-scm-input-message-container .monaco-editor textarea, .theia-scm-input-message textarea, textarea.theia-scm-input-message');
    if (!e) return null; e.focus(); return true; })()`);
check(input, 'the commit message box is there');
await app.send('Input.insertText', { text: message });
await sleep(300);
await key('Enter', 'Enter', 13, 2);
// No change is staged: Git asks whether to stage all and commit, as in VS Code.
for (let i = 0; i < 20; i++) {
    await sleep(300);
    const asked = await app.evaluate(`(() => { const b = [...document.querySelectorAll('.dialogControl button, .theia-button')].find(b => /^(Yes|Always)$/.test(b.textContent.trim()));
        if (b) { b.click(); return b.textContent.trim(); } return ''; })()`);
    if (asked || git('log', '-1', '--format=%s') === message) { break; }
}
let subject = '';
for (const end = Date.now() + 15000; Date.now() < end; await sleep(300)) {
    subject = git('log', '-1', '--format=%s');
    if (subject === message) { break; }
}
check(subject === message, `the commit is made from Source Control ("${subject}")`);
const head = git('rev-parse', 'HEAD');
const dot = await waitFor(`(() => { const d = document.querySelector('.ownstudio-timeline-dot[data-commit="${head}"]'); return d && { event: d.dataset.event, title: d.title }; })()`, 15000);
check(dot?.event === 'code' && dot.title.includes(message), `it becomes a "your own commit" dot with its message: ${JSON.stringify(dot)}`);
await app.evaluate(`(() => { const s = document.querySelector('.ownstudio-timeline-dots'), d = s?.querySelector('[data-commit="${head}"]'); if (d) s.scrollLeft = d.offsetLeft - s.clientWidth / 2; })()`);
await shot('v2-scm-dot.png');
// Luiz, 2026-12-03: a setup's origin is the Core copy new setups come from; Source Control offers no Sync or Publish
// (its big button, or the status bar's ⟳ 0↓ 3↑).
await sleep(3000);
const offers = await app.evaluate(`[...document.querySelectorAll('.theia-scm button, .theia-scm .theia-button, #theia-statusBar .element')]
    .map(e => (e.textContent + ' ' + (e.title || '')).trim()).filter(t => /Sync|Publish|Push|\\d+↓\\s*\\d+↑/.test(t))`);
check(!offers.length, `Source Control offers no Sync, Publish or Push (${JSON.stringify(offers)})`);
// Back to a workbench: Source Control leaves the left bar, which shows Design, Code, Lab again; the icon reopens it.
const leftTabs = `[...document.querySelectorAll('#theia-left-content-panel .lm-TabBar-tab[id^="shell-tab-"]')].map(t => t.id.replace('shell-tab-', '')).filter(id => !id.endsWith('-hidden'))`;
await app.clickOn('[id="shell-tab-explorer-view-container"]');
const left = await waitFor(`(() => { const t = ${leftTabs}; return t.length === 3 && t; })()`, 5000);
check(left && !left.some(t => /scm/.test(t)), `back in Code, the left bar is Design, Code, Lab again: ${JSON.stringify(left || await app.evaluate(leftTabs))}`);
await app.clickOn('#theia-statusBar .ownstudio-status-scm');
check(await waitFor(`!!document.querySelector('.theia-scm')?.getClientRects().length`), 'the status bar icon opens Source Control again');

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
