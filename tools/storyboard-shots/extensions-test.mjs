// SPDX-License-Identifier: LGPL-2.1-only
// #48 (Q217, ADR 0031): the Extensions view on all of Open VSX. On a copy of the trial setup, in run.sh's throwaway
// profile (the extension never reaches the user's own ~/.theia):
// 1. View › Extensions opens the view in the centre; before the search and the lists it says that extensions run
//    outside OwnStudio's limits; its parts are one above the other.
// 2. An extension from Open VSX (alefragnani's Bookmarks) is found and installed, and runs: its own code opens its
//    "What's New" page, and its panel is on the left bar after OwnStudio's three workbenches.
// 3. The window is reloaded: the panel is still there (the bars' tidy-up keeps an extension's panel).
// 4. The plugin host is killed: OwnStudio's own panels keep working (Design, Lab, the canvas and its Inspector write
//    setup.yaml), with no exception from OwnStudio.
// Needs the network (open-vsx.org). The board is the storyboard's fake Twist: no real board is linked.
//   OWNSTUDIO_STORYBOARD_BOARD=1 tools/storyboard-shots/run.sh <port> <setup> extensions-test.mjs <setup> [shots dir]
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
if (!process.env.OWNSTUDIO_STORYBOARD_BOARD) {
    // The Lab links the board it finds: this test is about extensions, and touches no real board.
    console.log('FAIL OWNSTUDIO_STORYBOARD_BOARD is not set: this test runs on the fake Twist only');
    process.exit(1);
}
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(6000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, ok, ms = 20000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => { await sleep(500); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const q = JSON.stringify;
const box = sel => app.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const click = async sel => {
    const at = await box(sel);
    if (!at) { return false; }
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await sleep(100);
    await app.click(at.x, at.y);
    await sleep(300);
    return true;
};
const key = async (k, code, vk, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp']) { await app.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers }); }
    if (k === 'Enter') { await app.send('Input.dispatchKeyEvent', { type: 'char', key: 'Enter', text: '\r' }); }
    await sleep(250);
};
const leftTabs = () => app.evaluate(`JSON.stringify([...document.querySelectorAll('.lm-TabBar.theia-app-left .lm-TabBar-tab')].filter(t => !t.id.endsWith('-hidden')).map(t => t.id.replace(/^shell-tab-/, '')))`).then(JSON.parse);
const mainTabs = () => app.evaluate(`JSON.stringify([...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab')].map(t => t.textContent.trim()))`).then(JSON.parse);
const VIEW = '#vsx-extensions-view-container';

// --- 1. the view, and what it says first -------------------------------------------------------------------------
check(await chooseMenu(app, 'View', 'Extensions'), 'View › Extensions');
await until(() => app.evaluate(`!!document.querySelector('#theia-main-content-panel ${VIEW}')`), v => v);
const layout = await app.evaluate(`(() => { const v = document.querySelector(${q(VIEW)}); if (!v) return null;
    const note = v.querySelector('[data-extensions-limits]'), search = v.querySelector('.vsx-search-container');
    const parts = [...v.querySelectorAll('.part')].map(p => p.getBoundingClientRect()).filter(r => r.height > 0);  // the search results part hides when empty
    return JSON.stringify({ inMain: !!v.closest('#theia-main-content-panel'), note: note?.innerText.trim() ?? '',
        noteVisible: !!note && note.getBoundingClientRect().height > 20, noteBelowSearch: !!note && !!search && note.getBoundingClientRect().top >= search.getBoundingClientRect().bottom,
        firstPart: v.querySelector('.part')?.id ?? '', stacked: parts.length > 1 && parts.every((r, i) => i === 0 || r.top >= parts[i - 1].bottom - 1) }); })()`).then(v => v && JSON.parse(v));
check(!!layout?.inMain, 'the Extensions view opens in the centre (the side bars keep frame 0\'s icons)');
check(/^Extensions run outside OwnStudio's limits\./.test(layout?.note ?? '') && /power confirmation/.test(layout?.note ?? '') && /panels keep working/.test(layout?.note ?? ''),
    `it says first that extensions run outside OwnStudio's limits: "${layout?.note}"`);
check(!!layout?.noteVisible && layout?.firstPart.endsWith('ownstudio.extensions-limits'), 'the note is the first part, shown, right under the search');
check(!!layout?.stacked, 'its parts are one above the other');
await shot('extensions-1-view.png');

// --- 2. find an extension on Open VSX, install it, it runs ---------------------------------------------------------
check(await click(`${VIEW} .vsx-search-container input`), 'the search box');
await app.send('Input.insertText', { text: 'Bookmarks alefragnani' });
const card = `(() => [...document.querySelectorAll('${VIEW} .theia-vsx-extension')].find(e => /alefragnani/.test(e.textContent) && /^Bookmarks\\b/.test(e.textContent.trim())))()`;
check(await until(() => app.evaluate(`!!${card}`), v => v, 30000), 'Open VSX finds alefragnani\'s Bookmarks');
await shot('extensions-2-found.png');
check(await app.evaluate(`(() => { const b = [...(${card}?.querySelectorAll('button') ?? [])].find(x => /^Install/.test(x.textContent.trim())); b?.click(); return !!b; })()`), 'Install');
// Theia may ask to trust the publisher first.
await sleep(1500);
const trust = await app.evaluate(`(() => { const b = [...document.querySelectorAll('.dialogOverlay button')].find(x => /Install|Trust/.test(x.textContent)); b?.click(); return b?.textContent ?? ''; })()`);
if (trust) { console.log(`     confirmed: "${trust}"`); }
const ran = await until(mainTabs, tabs => tabs.some(t => /What's New in Bookmarks/.test(t)), 90000);
check(ran.some(t => /What's New in Bookmarks/.test(t)), `the extension runs: its own code opened ${JSON.stringify(ran.find(t => /Bookmarks/.test(t)) ?? 'nothing')}`);
let tabs = await until(leftTabs, t => t.some(x => x.startsWith('plugin-view-container:')), 20000);
const panelOf = t => t.find(x => x.startsWith('plugin-view-container:'));
check(!!panelOf(tabs) && tabs.indexOf(panelOf(tabs)) >= 3 && tabs.slice(0, 3).join() === 'ownstudio.left.design,explorer-view-container,ownstudio.left.lab',
    `its panel is on the left bar, after the three workbenches: ${JSON.stringify(tabs)}`);
await shot('extensions-3-installed.png');

// --- 3. a reload: the tidy-up keeps the extension's panel ----------------------------------------------------------
await app.send('Page.reload');
await sleep(3000);
await waitForWindow(app);
await sleep(8000);
tabs = await until(leftTabs, t => t.some(x => x.startsWith('plugin-view-container:')), 30000);
check(!!panelOf(tabs) && tabs.slice(0, 3).join() === 'ownstudio.left.design,explorer-view-container,ownstudio.left.lab',
    `after a reload, the extension's panel is still on the left bar: ${JSON.stringify(tabs)}`);

// --- 4. the plugin host crashes: OwnStudio's panels keep working ---------------------------------------------------
const hosts = execFileSync('bash', ['-c', `ps -eo pid,ppid,args`], { encoding: 'utf8' }).split('\n').map(l => l.trim().split(/\s+/));
const backend = hosts.find(p => p.join(' ').includes('lib/backend/main.js') && p.join(' ').includes(`--remote-debugging-port=${port}`))?.[0];
const host = hosts.find(p => p[1] === backend && p.join(' ').includes('lib/backend/plugin-host'))?.[0];
check(!!host, `the plugin host of this window: pid ${host} (backend ${backend})`);
const before = exceptions.length;
if (host) { process.kill(Number(host), 'SIGKILL'); }
await sleep(4000);
const stillThere = !!host && (() => { try { process.kill(Number(host), 0); return true; } catch { return false; } })();
check(!stillThere, 'the plugin host is gone');
const notes = await app.evaluate(`[...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item')].map(e => e.textContent.trim()).join(' | ')`);
console.log(`     notifications: ${notes || 'none'}`);
for (const id of ['design', 'lab']) {
    await app.clickOn(`[id="shell-tab-ownstudio.left.${id}"]`);
    const shown = await until(() => app.evaluate(`document.body.dataset.ownstudioWorkbench ?? ''`), v => v === id, 8000);
    const centre = await app.evaluate(`(() => { const e = document.getElementById('ownstudio.workbench.${id}'); return !!e && e.getBoundingClientRect().height > 50 && e.innerText.trim().length > 20; })()`);
    check(shown === id && centre, `${id === 'design' ? 'Design' : 'Lab'} opens and shows its content after the crash`);
}
await shot('extensions-4-after-crash-lab.png');
await app.evaluate(`document.querySelector('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]')?.click(); true`);
await sleep(800);
const yaml = path.join(setup, 'ownstudio/setup.yaml');
const voltage = () => /id: dc-source[\s\S]*?voltage: ([\d.]+)/.exec(fs.readFileSync(yaml, 'utf8'))?.[1];
const was = voltage();
const to = was === '24' ? '26' : '24';
await click('#ownstudio\\.canvas .react-flow__node[data-id="dc-source"] .ownstudio-node-head');
await sleep(600);
if (await click('#ownstudio\\.inspector [data-field-label="Voltage"] input')) {
    await key('a', 'KeyA', 65, 2);
    await app.send('Input.insertText', { text: to });
    await key('Enter', 'Enter', 13);
}
const now = await until(async () => voltage(), v => v === to, 15000);
check(now === to, `the canvas and its Inspector still write the setup: Voltage ${was} → ${now} V in setup.yaml`);
await shot('extensions-5-after-crash-canvas.png');
const ours = exceptions.slice(before).filter(e => /ownstudio/i.test(e ?? ''));
check(!ours.length, `no exception from OwnStudio after the crash${ours.length ? `: ${ours.join(' | ')}` : ''}`);
check(!exceptions.slice(0, before).length, `no browser exception before the crash${before ? `: ${exceptions.slice(0, before).join(' | ')}` : ''}`);

console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
