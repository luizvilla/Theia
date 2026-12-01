// SPDX-License-Identifier: LGPL-2.1-only
// #68 (Q248): off the happy path. With files open and edited, every button, link and menu item of the window
// is pressed, twice over, and after each one nothing may throw, report an error, or show a broken text. What
// switches power on, writes a board, quits, or needs a person's account is left out by name, and listed.
//   tools/storyboard-shots/run.sh <port> <setup> tools/storyboard-shots/offpath-test.mjs <setup>
import * as fs from 'node:fs';
import * as path from 'node:path';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup] = process.argv.slice(2);
const shots = process.env.SHOTS ?? '/data/ownstudio/build/fixes';
const app = await connect(port);
await app.send('Runtime.enable');
const thrown = [];
app.on('Runtime.exceptionThrown', e => {
    const d = e.exceptionDetails ?? {};
    const preview = d.exception?.preview?.properties?.map(p => `${p.name}=${p.value}`).join(', ');
    const where = d.stackTrace?.callFrames?.slice(0, 4).map(f => `${f.functionName || '?'}:${f.lineNumber}`).join(' < ');
    thrown.push([d.exception?.description ?? d.text, preview && `{${preview}}`, where].filter(Boolean).join(' ').slice(0, 300));
});
await waitForWindow(app);
await sleep(6000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const key = async (k, vk) => { for (const type of ['keyDown', 'keyUp']) { await app.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: vk }); } await sleep(150); };

/** Never pressed: power, the board's firmware, the window itself, other people's accounts, the system's file dialogs. */
const LEFT_OUT = [/capture from/i, /switch on/i, /^run on the board/i, /upload/i, /flash/i, /^quit$/i, /minimi[sz]e|maximi[sz]e|restore down/i, /^close$/i, /^install/i, /sign in|log ?in|account/i,
    /open setup/i, /open recent/i, /new setup/i, /^save as/i, /^report$/i, /run procedure/i, /serial/i, /open in browser|datasheet|documentation|report a problem|^about$/i, /send|mic/i, /examples of the board/i, /new window/i, /^stop$/i, /open in pulsimgui/i, /^\d+$/];
const leftOut = new Set();
const skip = label => { const out = LEFT_OUT.some(p => p.test(label)); if (out) { leftOut.add(label.slice(0, 40)); } return out; };
/** Broken text in the centre, the panels or a notification. */
const BROKEN = /ENOENT|Unable to read|\[object Object\]|\bundefined\b|\bNaN\b|Cannot read properties|is not a function|Traceback|No such file/;
const problems = [];
const state = () => app.evaluate(`(() => {
    const visible = e => e.getClientRects().length > 0;
    const texts = [...document.querySelectorAll('.ownstudio-workbench, .ownstudio-panel, .ownstudio-report, #ownstudio\\\\.procedure, #ownstudio\\\\.timeline, .ownstudio-setup-files')].filter(visible).map(e => e.innerText).join('\\n');
    const errors = [...document.querySelectorAll('.theia-notification-list-item')].filter(e => visible(e) && e.querySelector('.codicon-error, .error')).map(e => e.innerText.replace(/\\s+/g, ' ').slice(0, 160));
    return { texts, errors, dialog: [...document.querySelectorAll('.dialogOverlay')].filter(visible).map(e => e.innerText.slice(0, 120)).join(' ') };
})()`);
const tidy = async () => {
    // Out of any picker, dialog, menu or notification, as a person backs out.
    for (let i = 0; i < 3; i++) { await key('Escape', 27); }
    await app.evaluate(`(() => { for (const b of document.querySelectorAll('.dialogOverlay .theia-button.secondary, .dialogOverlay .dialogClose')) b.click();
        for (const b of document.querySelectorAll('.theia-notification-list-item .codicon-close, .theia-notification-list-item .clear')) b.click(); })()`);
    await sleep(150);
};
const look = async what => {
    const s = await state().catch(e => ({ texts: '', errors: [`the window is gone: ${e.message}`], dialog: '' }));
    const broken = s.texts.split('\n').filter(l => BROKEN.test(l)).slice(0, 2);
    if (broken.length) { problems.push(`${what}: shows "${broken.join(' / ').slice(0, 160)}"`); }
    for (const e of s.errors) { problems.push(`${what}: error "${e}"`); }
    while (thrown.length) { problems.push(`${what}: throws "${thrown.shift()}"`); }
};
const workbench = async id => {
    if (await app.evaluate('document.body.dataset.ownstudioWorkbench') !== id) {
        await app.clickOn(id === 'code' ? '[id="shell-tab-explorer-view-container"]' : `[id="shell-tab-ownstudio.left.${id}"]`); await sleep(1500);
    }
};
/** The pressable things in sight, each with a label and a way to find it again. */
const pressables = () => app.evaluate(`(() => {
    const out = []; const seen = new Set();
    for (const e of document.querySelectorAll('#theia-main-content-panel button, #theia-main-content-panel a[href="#"], #theia-left-content-panel button, #theia-left-content-panel a[href="#"], #theia-left-content-panel [data-sheet], #theia-left-content-panel [data-check] button, #theia-left-content-panel .ownstudio-part, #theia-right-content-panel button, #theia-right-content-panel a[href="#"], #theia-right-content-panel [data-part], #theia-bottom-content-panel button, #ownstudio\\\\.timeline button, .react-flow__node, .ownstudio-inside-block')) {
        const r = e.getBoundingClientRect();
        if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || e.disabled || e.closest('.monaco-editor')) continue;
        const label = (e.innerText || e.title || e.getAttribute('aria-label') || e.dataset.id || e.dataset.part || '').replace(/\\s+/g, ' ').trim();
        const id = (e.closest('[id]')?.id ?? '') + '|' + label;
        if (seen.has(id)) continue; seen.add(id);
        out.push({ label, id, x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 12) });
    }
    return out; })()`);

// Files open and edited.
await workbench('code');
for (const file of ['src/main.cpp', 'src/control.cpp']) { await app.clickOn(`[data-file="${file}"]`); await sleep(1500); }
await look('opening files');
let pressed = 0;
for (let round = 1; round <= 2; round++) {
    for (const bench of ['design', 'code', 'lab']) {
        await workbench(bench);
        const done = new Set();
        for (let pass = 0; pass < 60; pass++) {
            const next = (await pressables()).find(p => !done.has(p.id) && (done.add(p.id), true) && !skip(p.label));
            if (!next) { if (pass && (await pressables()).every(p => done.has(p.id) || skip(p.label))) { break; } continue; }
            await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: next.x, y: next.y });
            await app.click(next.x, next.y);
            await sleep(700);
            pressed++;
            await look(`${bench}: "${next.label.slice(0, 50)}"`);
            // A simulation started here is cancelled, as a person changes their mind.
            await app.evaluate(`document.querySelector('[data-stop-run]')?.click()`);
            await tidy();
            await workbench(bench);
        }
    }
    fs.writeFileSync(path.join(shots, `offpath-${round}.png`), await app.screenshot());
}
// The menus: every item that is not left out; not-available ones must be greyed out.
let items = 0;
for (let m = 1; m <= 8; m++) {
    const open = async () => { await app.clickOn(`#theia-top-panel .lm-MenuBar-item:nth-child(${m})`); await sleep(350); };
    await open();
    const labels = await app.evaluate(`[...document.querySelectorAll('.lm-Menu .lm-Menu-item')].filter(e => e.dataset.type === 'command').map(e => ({ label: e.querySelector('.lm-Menu-itemLabel')?.textContent ?? '', off: e.classList.contains('lm-mod-disabled') }))`);
    await key('Escape', 27); await key('Escape', 27);
    for (const item of labels) {
        if (/not available yet/.test(item.label)) { check(item.off, `menu: "${item.label}" is greyed out`); continue; }
        if (item.off || skip(item.label)) { continue; }
        await open();
        const at = await app.evaluate(`(() => { const e = [...document.querySelectorAll('.lm-Menu .lm-Menu-item')].find(e => e.querySelector('.lm-Menu-itemLabel')?.textContent === ${JSON.stringify(item.label)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }; })()`);
        if (!at) { continue; }
        await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y }); await sleep(200);
        await app.click(at.x, at.y); await sleep(900);
        items++;
        await look(`menu: "${item.label}"`);
        if (/^build$/i.test(item.label)) { await sleep(6000); await look('menu: Build, done'); }
        await tidy();
    }
}
await sleep(2000);
await look('at the end');
check(await app.evaluate(`!!document.querySelector('#ownstudio\\\\.timeline')`), 'the window is still there');
check(pressed > 40 && items > 15, `${pressed} presses and ${items} menu items`);
const unique = [...new Set(problems)];
check(!unique.length, `nothing throws, fails or shows broken text${unique.length ? `:\n       ${unique.slice(0, 25).join('\n       ')}` : ''}`);
console.log(`     left out: ${[...leftOut].join(' | ')}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
