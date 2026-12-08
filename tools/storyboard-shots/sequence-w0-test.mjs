// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W0 (#86), "done when": the prototype's sequence drawn by Blockly in OwnStudio
// matches the prototype side by side; the prototype's drags give the same tree; it
// survives a reload.
//
// The same drags, described by what they do (a block, by its text, put after, before,
// into or at the end of another, or deleted), are made with the mouse in the prototype
// (docs/design/prototype-blockly-levels.html, HTML drag and drop) and in OwnStudio
// (Blockly). After each one both trees are read, as the prototype prints it, and must be
// equal. Screenshots of both, before and after, go to the output folder to be looked at.
// The drag that puts a power block inside another is held before release in both, to
// show the red line and its sentence, then released: nothing changes.
//
// Usage: run.sh <port> <setup copy> tools/storyboard-shots/sequence-w0-test.mjs <setup copy> <output folder>
// Playwright: PLAYWRIGHT_DIR (default ~/code/modular/node_modules/playwright) and its
// headless shell (PLAYWRIGHT_SHELL) for the prototype; OwnStudio is reached over its debug port.
import { createRequire } from 'module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const SHELL = process.env.PLAYWRIGHT_SHELL
    || path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell');
const { dump, fromWorkspaceState } = await import(path.join(root, 'app/packages/ownstudio-core/lib/common/sequence.js'));

const [port, setup, out = '/tmp/w0'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = { drags: [], failures: [] };
const fail = text => { results.failures.push(text); console.error('FAIL', text); };

// What the drags do. `from: 'palette'` takes a block from the palette; `nth` picks among equal texts.
const DRAGS = [
    { name: 'a step moves into the loop, after the capture', block: 'Wait 200 ms', to: 'after', target: 'Capture V_LOW1 I_LOW1' },
    { name: 'a loop from the palette, after the first set', block: 'Repeat 3 times', from: 'palette', to: 'after', target: 'Set reference to 12 V' },
    { name: 'a capture from the palette, into the empty loop', block: 'Capture V_LOW1', from: 'palette', to: 'into', target: 'Repeat 3 times' },
    { name: 'power inside power is refused', block: 'With the power on', from: 'palette', to: 'after', target: 'Capture V_LOW1', refused: true },
    { name: 'a loop by its header, with its steps, after the question', block: 'For each I_load in 2 A, 4 A', to: 'after', target: 'Ask: "Load back to 2 A?"' },
    { name: 'a step, before the power level', block: 'Monitor V_HIGH while it runs', to: 'before', target: 'With the power on' },
    { name: 'a second power block after the first: allowed', block: 'With the power on', from: 'palette', to: 'after', target: 'With the power on' },
    { name: 'a step to the bin', block: 'Ask: "Load back to 2 A?"', to: 'delete' },
    { name: 'a wait from the palette, at the end of the first power level', block: 'Wait 100 ms', from: 'palette', to: 'end', target: 'With the power on' },
    { name: 'the moved step back on top of the sequence', block: 'Monitor V_HIGH while it runs', to: 'before', target: 'With the power on' },
];

// ---- the prototype -------------------------------------------------------------------
const browser = await chromium.launch({ executablePath: SHELL });
const proto = await browser.newPage({ viewport: { width: 1500, height: 900 } });
await proto.goto('file://' + path.join(root, 'docs/design/prototype-blockly-levels.html'));
await proto.waitForSelector('#seq .lvl');
const protoTree = async () => (await proto.textContent('#state')).split('TREE\n')[1];

const protoBox = (block, nth = 0, palette = false) => proto.evaluate(([block, nth, palette]) => {
    const norm = s => s.replace(/\s+/g, ' ').trim();
    const box = e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    if (palette) {
        const label = e => norm((e.querySelector(':scope>.head') ?? e).textContent);     // a level by its header
        const e = [...document.querySelectorAll('#palette [data-pal]')].filter(e => label(e) === block)[nth];
        return e && { grab: box(e) };
    }
    const steps = [...document.querySelectorAll('#seq .b')].filter(e => norm(e.textContent) === block);
    if (steps[nth]) {
        return { step: box(steps[nth]) };
    }
    const lvl = [...document.querySelectorAll('#seq .lvl')].filter(l => norm(l.querySelector(':scope>.head').textContent) === block)[nth];
    return lvl && { head: box(lvl.querySelector(':scope>.head')), foot: box(lvl.querySelector(':scope>.foot')),
        body: box(lvl.querySelector(':scope>.body')), empty: !lvl.querySelector(':scope>.body>[data-id]') };
}, [block, nth, palette]);

async function protoDrag(d, hold) {
    const src = await protoBox(d.block, d.nth ?? 0, d.from === 'palette');
    if (!src) { throw new Error(`the prototype has no block "${d.block}"`); }
    const s = src.grab ?? src.step ?? src.head;
    const start = { x: s.x + 20, y: s.y + s.h / 2 };
    let end;
    if (d.to === 'delete') {
        const r = await proto.evaluate(() => { const b = document.getElementById('bin').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
        end = r;
    } else {
        const t = await protoBox(d.target, d.targetNth ?? 0);
        if (d.to === 'after') { const e = t.step ?? t.foot; end = { x: e.x + 20, y: e.y + e.h - 3 }; }
        if (d.to === 'before') { const e = t.step ?? t.head; end = { x: e.x + 20, y: e.y + 3 }; }
        if (d.to === 'into') { end = { x: t.body.x + 30, y: t.body.y + t.body.h / 2 }; }
        if (d.to === 'end') { end = t.empty ? { x: t.body.x + 30, y: t.body.y + t.body.h / 2 } : { x: t.foot.x + 20, y: t.foot.y + 3 }; }
    }
    await proto.mouse.move(start.x, start.y);
    await proto.mouse.down();
    await proto.mouse.move(end.x, end.y, { steps: 12 });
    if (hold) {
        await sleep(200);
        await proto.screenshot({ path: path.join(out, `${hold}-prototype.png`) });
    }
    await proto.mouse.up();
    await sleep(200);
}

// ---- OwnStudio -------------------------------------------------------------------------
const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools')) ;
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);

async function openSequence() {
    // Right after start-up the command palette sometimes drops the Enter (as Quick Open in the navigation test): try three times.
    for (let attempt = 0; attempt < 3; attempt++) {
        await page.click('#theia-main-content-panel');
        await page.keyboard.press('F1');
        await page.waitForSelector('.quick-input-widget', { state: 'visible', timeout: 10000 });
        await page.keyboard.type('Open the Prototype Sequence');
        await sleep(1000);
        await page.keyboard.press('Enter');
        try {
            await page.waitForSelector('.ownstudio-sequence[data-tree]', { timeout: 10000 });
            // the side and bottom panels folded (a click on the open tab folds it), so the sequence has the prototype's room
            for (const bar of ['#theia-bottom-content-panel .lm-TabBar', '.lm-TabBar.theia-app-left', '.lm-TabBar.theia-app-right']) {
                const panel = { '#theia-bottom-content-panel .lm-TabBar': 'theia-bottom-content-panel',
                    '.lm-TabBar.theia-app-left': 'theia-left-content-panel', '.lm-TabBar.theia-app-right': 'theia-right-content-panel' }[bar];
                const open = await page.evaluate(id => { const e = document.getElementById(id); return !!e && e.offsetWidth > 0 && e.offsetHeight > 0 && !e.classList.contains('lm-mod-hidden'); }, panel);
                if (open) {
                    await page.click(`${bar} .lm-TabBar-tab.lm-mod-current`);
                    await sleep(500);
                }
            }
            const bottomOpen = () => page.evaluate(() => { const e = document.getElementById('theia-bottom-content-panel'); return !!e && e.offsetHeight > 0 && !e.classList.contains('lm-mod-hidden'); });
            if (await bottomOpen()) {
                await page.keyboard.press('F1');
                await page.waitForSelector('.quick-input-widget', { state: 'visible', timeout: 10000 });
                await page.keyboard.type('Toggle Bottom Panel');
                await sleep(800);
                await page.keyboard.press('Enter');
                await sleep(800);
            }
            if (await bottomOpen()) console.error('the bottom panel stays open: the sequence has less room than in the prototype');
            await sleep(1500);
            return;
        } catch {
            await page.keyboard.press('Escape');
            await sleep(1000);
        }
    }
    throw new Error('the sequence did not open from the command palette');
}
const appTree = () => page.evaluate(() => document.querySelector('.ownstudio-sequence:not(.lm-mod-hidden)')?.dataset.tree);

const appBox = (block, nth = 0, palette = false) => page.evaluate(([block, nth, palette]) => {
    const all = [...document.querySelectorAll('.ownstudio-sequence:not(.lm-mod-hidden) [data-seq-text]')]
        .filter(e => !!e.closest('.blocklyFlyout') === palette && e.dataset.seqText === block && !e.closest('.blocklyDragging'));
    const e = all[nth];
    if (!e) return undefined;
    const r = e.querySelector(':scope>.blocklyPath').getBoundingClientRect();
    const level = e.dataset.headEnd !== undefined;
    const kids = level && [...e.children].some(c => c.matches('g[data-seq-text]'));
    return { x: r.x, y: r.y, w: r.width, h: +e.dataset.drawnHeight, level,
        headEnd: +e.dataset.headEnd, footStart: +e.dataset.footStart, empty: level && !kids };
}, [block, nth, palette]);

async function appDrag(d, hold) {
    const s = await appBox(d.block, d.nth ?? 0, d.from === 'palette');
    if (!s) { throw new Error(`OwnStudio has no block "${d.block}"`); }
    const grab = s.level ? { x: 30, y: 10 } : { x: Math.min(30, s.w / 2), y: s.h / 2 };
    // Lift the block first: Blockly closes the gap it leaves at once, so the target is measured after.
    await page.mouse.move(s.x + grab.x, s.y + grab.y);
    await page.mouse.down();
    await page.mouse.move(s.x + grab.x + 10, s.y + grab.y + 10, { steps: 4 });
    await sleep(150);
    let end;
    if (d.to === 'delete') {
        const f = await page.evaluate(() => { const r = document.querySelector('.ownstudio-sequence:not(.lm-mod-hidden) .blocklyFlyout').getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height - 60 }; });
        end = f;
    } else {
        const t = await appBox(d.target, d.targetNth ?? 0);
        if (!t) { throw new Error(`OwnStudio has no block "${d.target}"`); }
        const GAP = 4;
        if (d.to === 'after') end = { x: t.x + grab.x, y: t.y + t.h + GAP + grab.y };
        if (d.to === 'before') end = { x: t.x + grab.x, y: t.y + grab.y };
        if (d.to === 'into' || (d.to === 'end' && t.empty)) end = { x: t.x + 20 + grab.x, y: t.y + t.headEnd + 5 + grab.y };
        else if (d.to === 'end') end = { x: t.x + 20 + grab.x, y: t.y + t.footStart - 1 + grab.y };
    }
    await page.mouse.move(end.x, end.y, { steps: 16 });
    await sleep(250);
    if (hold) {
        await page.screenshot({ path: path.join(out, `${hold}-ownstudio.png`) });
        results.refusedSentence = await page.evaluate(() => document.querySelector('.ownstudio-drop-refused')?.textContent ?? null);
    }
    await page.mouse.up();
    await sleep(900);
}

async function shoot(name) {
    await proto.screenshot({ path: path.join(out, `${name}-prototype.png`) });
    const widget = await page.$('.ownstudio-sequence:not(.lm-mod-hidden)');
    await widget.screenshot({ path: path.join(out, `${name}-ownstudio.png`) });
}

// ---- the run ----------------------------------------------------------------------------
await openSequence();
const first = { prototype: await protoTree(), ownstudio: await appTree() };
if (first.prototype !== first.ownstudio) fail(`the first trees differ:\n${first.prototype}\n---\n${first.ownstudio}`);
await shoot('w0-00-start');
if (process.env.W0_LOOK_ONLY) {     // while building the look: the window and every block's place, then stop
    await page.screenshot({ path: path.join(out, 'w0-window.png') });
    console.log(JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.ownstudio-sequence [data-seq-text]')].map(e => {
        const r = e.querySelector(':scope>.blocklyPath').getBoundingClientRect();
        return [e.closest('.blocklyFlyout') ? 'palette' : 'seq', e.dataset.seqText, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    })), null, 0));
    await browser.close(); await app.close(); process.exit(0);
}

let i = 0;
for (const d of DRAGS) {
    i++;
    const before = await appTree();
    const hold = d.refused ? `w0-${String(i).padStart(2, '0')}-held` : undefined;
    try { await protoDrag(d, hold); } catch (error) { fail(`${d.name}, in the prototype: ${error.message}`); }
    try { await appDrag(d, hold); } catch (error) { fail(`${d.name}, in OwnStudio: ${error.message}`); }
    const p = await protoTree(), o = await appTree();
    const ok = p === o && (!d.refused || o === before);
    results.drags.push({ name: d.name, ok, ...(ok ? {} : { prototype: p, ownstudio: o }) });
    if (!ok) fail(`after "${d.name}" the trees differ`);
    if (i === DRAGS.length || d.refused) await shoot(`w0-${String(i).padStart(2, '0')}-after`);
}
if (results.refusedSentence !== 'Power is already on here') fail(`while held, the refusal said ${JSON.stringify(results.refusedSentence)}`);

// The file on disk, then a reload of the window.
const last = await appTree();
await sleep(1500);
const file = path.join(setup, 'ownstudio/procedures/prototype.blockly');
const onDisk = dump(fromWorkspaceState(JSON.parse(fs.readFileSync(file, 'utf8'))));
if (onDisk !== last) fail(`the file holds another tree:\n${onDisk}`);
await page.reload();
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
let restored = false;
for (let n = 0; n < 40 && !restored; n++) {
    await sleep(500);
    restored = !!await page.$('.ownstudio-sequence[data-tree]');
}
results.tabReopened = restored;
if (!restored) await openSequence();
await sleep(1500);
const after = await appTree();
if (after !== last) fail(`after the reload the tree is:\n${after}`);
await shoot('w0-99-reloaded');

results.pass = results.failures.length === 0;
results.lastTree = last;
console.log(JSON.stringify(results, null, 1));
await browser.close();
await app.close();
process.exit(results.pass ? 0 : 1);
