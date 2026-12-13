// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L1 (frame 31): Setup settings › Libraries on the stand-in GitHub. Setup → Settings… opens it; four
// sections, Libraries first; one row per library Core offers, its line from library.json; the pin on hover (ⓘ);
// a library main.cpp includes refuses to switch off, with its line, which opens main.cpp there; a switch off and
// on is one timeline dot each, written only in src/app.ini; Add a library by its GitHub address; Show its code
// opens the library at its pin; the gear beside LIBRARIES in the file list opens it again; Core's platformio.ini
// never written. Run through `settings-3b-test.sh l1`, which makes the stand-in and the setup.
//   tools/storyboard-shots/run.sh <port> <setup> tools/storyboard-shots/settings-l1-test.mjs <setup>
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup] = process.argv.slice(2);
const app = await connect(port);
await waitForWindow(app);
await sleep(3000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const save = async name => { if (process.env.SHOT_DIR) { fs.writeFileSync(`${process.env.SHOT_DIR}/${name}.png`, await app.screenshot()); } };
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' });
const appIni = () => fs.readFileSync(path.join(setup, 'src/app.ini'), 'utf8');
const dots = () => git('log', '--format=%s').trim().split('\n');
const until = async (what, ms = 15000) => {
    const start = Date.now();
    let value;
    while (Date.now() - start < ms) {
        value = await app.evaluate(what).catch(() => undefined);
        if (value) { return value; }
        await sleep(200);
    }
    return value;
};
const rows = () => app.evaluate(`[...document.querySelectorAll('[data-library]')].map(e => ({
    name: e.dataset.library, enabled: e.dataset.enabled === 'true',
    line: e.querySelector('.ownstudio-settings-row-line')?.textContent.trim(),
    chip: e.querySelector('[data-library-chip]')?.textContent ?? '',
    pin: e.querySelector('[data-library-pin]')?.title ?? '' }))`);
/** A hand's click: the pointer moves onto the element first (Theia acts on clicks after a move). */
const press = async selector => {
    const at = await app.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null;
        const r = e.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
    if (!at) { return false; }
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await sleep(200);
    await app.click(at.x, at.y);
    return true;
};
const row = async name => (await rows()).find(r => r.name === name);
const coreIni = fs.readFileSync(path.join(setup, 'platformio.ini'), 'utf8');
const pinOf = name => (appIni().match(new RegExp(`${name} = \\S+#([0-9a-f]{40})`)) ?? [])[1];

// --- Setup → Settings… ---------------------------------------------------------------------------------
check(await chooseMenu(app, 'Setup', 'Settings…'), 'Setup → Settings… is in the menu');
check(!!await until(`!!document.querySelector('[data-settings-body="libraries"] [data-library]')`), 'it opens Setup settings on Libraries');
const sections = await app.evaluate(`[...document.querySelectorAll('[data-settings-section]')].map(e => e.textContent.trim())`);
check(JSON.stringify(sections) === '["Libraries","Updates","Sharing","People"]', `four sections, Libraries first (${sections})`);
await until(`document.querySelector('[data-library="thingset"] .ownstudio-settings-row-line')?.textContent.trim().length > 1`);
let r = await rows();
check(JSON.stringify(r.map(x => x.name)) === '["control_library","scope","thingset"]', `one row per library Core offers (${r.map(x => x.name)})`);
check(r[0].line === 'PI, PID and filters for the control law' && r[2].line === 'data objects over USB',
    `each row's line comes from its library.json ("${r[0].line}", "${r[2].line}")`);
check(r[0].enabled && r[1].enabled && !r[2].enabled, 'the example\'s two libraries are on, the third off');
check(r.every(x => x.chip === ''), `no chip on a pinned library or an off one Core does not enable (${r.map(x => x.chip || '-')})`);
const pin = pinOf('control_library');
check(!!pin && r[0].pin.startsWith(`Kept at the version you built with: ${pin.slice(0, 7)}, from main`), `the pin is on hover (ⓘ): "${r[0].pin.split('\n')[0]}"`);
check(!/[0-9a-f]{7}/.test(await app.evaluate(`[...document.querySelectorAll('[data-library]')].map(e => e.innerText).join(' ')`)),
    'no commit shown in the rows themselves');
await save('l1-libraries');

// --- Q351: a library main.cpp includes refuses to switch off -------------------------------------------
const before = dots().length;
await app.clickOn('[data-library-switch="control_library"]');
const said = await until(`document.querySelector('[data-library="control_library"] [data-library-said]')?.textContent`);
check(said === 'main.cpp uses it, line 1', `control_library refuses to switch off: "${said}"`);
check(dots().length === before && pinOf('control_library') === pin, 'and nothing changed');
await app.clickOn('[data-library="control_library"] [data-library-said] a');
const title = await until(`(() => { const t = document.querySelector('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel')?.textContent; return t === 'main.cpp' ? t : ''; })()`, 8000);
check(title === 'main.cpp', `its line opens main.cpp (${title || 'not opened'})`);
await chooseMenu(app, 'Setup', 'Settings…');
await until(`document.querySelector('[data-library]')`);

// --- a switch off and on is one dot each ------------------------------------------------------------------
await app.clickOn('[data-library-switch="scope"]');
await until(`document.querySelector('[data-library="scope"]')?.dataset.enabled === 'false'`);
check(dots()[0] === 'library scope: off' && dots().length === before + 1, `switching scope off is one dot ("${dots()[0]}")`);
check(!/^\s*scope\s*=/m.test(appIni()), 'scope left src/app.ini');
check((await row('scope')).chip === 'recommended', `Core enables it, so it shows as recommended ("${(await row('scope')).chip}")`);
await app.clickOn('[data-library-switch="thingset"]');
await until(`document.querySelector('[data-library="thingset"]')?.dataset.enabled === 'true'`);
check(dots()[0] === 'library thingset: on' && dots().length === before + 2, `switching thingset on is one dot ("${dots()[0]}")`);
check(/^ {4}thingset = https:\/\/github\.com\/owntech-foundation\/thingset-zephyr\.git#[0-9a-f]{40} {2}; branch main$/m.test(appIni()),
    'thingset is written pinned in src/app.ini, its branch beside it');
const strip = await until(`[...document.querySelectorAll('#ownstudio\\\\.timeline [data-dot-event="library"], #ownstudio\\\\.timeline [data-event="library"]')].length`, 8000);
check(strip >= 1, `the timeline shows the library dots (${strip ?? 0})`);
check(git('status', '--porcelain').trim() === '', 'the setup is clean after each switch');

// --- Add a library by its GitHub address ------------------------------------------------------------------
await app.clickOn('[data-library-add]');
await until(`document.querySelector('[data-library-address]')`);
await app.clickOn('[data-library-address]');
await app.send('Input.insertText', { text: 'gitlab.com/jean/my_filters' });
await app.clickOn('[data-library-add-confirm]');
const problem = await until(`document.querySelector('[data-library-add-problem]')?.textContent`);
check(/GitHub address/.test(problem ?? ''), `an address that is not GitHub's is refused ("${problem}")`);
await app.evaluate(`(() => { const i = document.querySelector('[data-library-address]'); i.select(); })()`);
await app.send('Input.insertText', { text: 'https://github.com/jean/my_filters' });
await app.clickOn('[data-library-add-confirm]');
const added = await until(`document.querySelector('[data-library="my_filters"] .ownstudio-settings-row-line')?.textContent.trim() || ''`, 20000);
check(added === 'a notch filter', `the added library shows with its line ("${added}")`);
check(dots()[0] === 'library my_filters: added' && /^ {4}my_filters = https:\/\/github\.com\/jean\/my_filters\.git#[0-9a-f]{40}/m.test(appIni()),
    'adding it is one dot, pinned in src/app.ini');
await save('l1-added');

// --- ⋯ › Show its code; ⋯ › Remove for an added one ---------------------------------------------------------------
await app.clickOn('[data-library-more="control_library"]');
await sleep(300);
const actions = await app.evaluate(`[...document.querySelectorAll('[data-library-menu="control_library"] [data-library-action]')].map(e => e.textContent)`);
check(JSON.stringify(actions) === '["Edit this library","Show its code"]', `⋯ of an offered library holds Edit this library (L6) and Show its code (${actions})`);
await app.clickOn('[data-library-menu="control_library"] [data-library-action="show"]');
await sleep(1500);
const opened = process.env.OWNSTUDIO_OPEN_LOG && fs.existsSync(process.env.OWNSTUDIO_OPEN_LOG) ? fs.readFileSync(process.env.OWNSTUDIO_OPEN_LOG, 'utf8') : '';
check(opened.includes(`https://github.com/owntech-foundation/control_library/tree/${pin}`), `Show its code opens the library at its pin (${opened.trim() || 'nothing'})`);
await app.clickOn('[data-library-more="my_filters"]');
await sleep(300);
await app.clickOn('[data-library-menu="my_filters"] [data-library-action="remove"]');
await until(`!document.querySelector('[data-library="my_filters"]')`);
check(dots()[0] === 'library my_filters: off' && !/my_filters/.test(appIni()), `Remove takes an added library away, one dot ("${dots()[0]}")`);

// --- the gear beside LIBRARIES ------------------------------------------------------------------------------
const closeAt = await app.evaluate(`(() => { const t = [...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab')].find(e => e.textContent.includes('Setup settings'));
    const c = t?.querySelector('.lm-TabBar-tabCloseIcon'); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
if (closeAt) { await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: closeAt.x, y: closeAt.y }); await sleep(200); await app.click(closeAt.x, closeAt.y); }
await sleep(800);
check(!await app.evaluate(`!!document.querySelector('[data-settings-body]')?.getClientRects().length`), 'Setup settings closed');
await app.evaluate(`document.querySelector('[data-workbench="code"], #ownstudio-workbench-code')?.click()`);
const files = await until(`[...document.querySelectorAll('[data-file-group="libraries"] [data-library-file]')].map(e => e.dataset.libraryFile).join(',')`);
check(files === 'control_library,thingset', `LIBRARIES in the file list shows the setup's libraries (${files})`);
check(await press('[data-libraries-gear]'), 'the gear beside LIBRARIES is there');
check(!!await until(`!!document.querySelector('[data-settings-body="libraries"] [data-library]')?.getClientRects().length`), 'and opens Setup settings › Libraries');
await save('l1-gear');

// --- Core's file never written --------------------------------------------------------------------------------
check(fs.readFileSync(path.join(setup, 'platformio.ini'), 'utf8') === coreIni && git('log', '--format=%h', '--', 'platformio.ini').trim().split('\n').length === 1,
    "Core's platformio.ini never written");

app.close();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
