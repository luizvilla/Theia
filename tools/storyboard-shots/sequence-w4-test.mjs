// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W4 (#90), round 2, frame 27: the eleven blocks in the editor.
//
// "Lab: New Sequence (Blocks)" opens the board's capture redrawn in blocks; its Generated Python
// panel shows what the blocks generate (the file python/tests/data/capture_sequence.py, which the
// runner is tested with). Values are typed into the chips: a bad one is refused with its sentence
// on the chip and in the list above the blocks, and the Python waits until it is put right. A
// check block comes from the palette. A signal list grows by typing into one of its chips. The
// fields survive a reload. "Edit as Python" asks, then leaves capture.py (the person's now) in
// place of capture.blockly and opens it.
//
// Usage: run.sh <port> <setup copy> tools/storyboard-shots/sequence-w4-test.mjs <setup copy> <output folder>
import { createRequire } from 'module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const { dump, fromWorkspaceState } = await import(path.join(root, 'app/packages/ownstudio-core/lib/common/sequence.js'));

const [port, setup, out = '/tmp/w4'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = { steps: [], failures: [] };
const fail = text => { results.failures.push(text); console.error('FAIL', text); };
const check = (name, ok, detail) => { results.steps.push({ name, ok }); if (!ok) fail(`${name}${detail ? `: ${detail}` : ''}`); };
const FILE = path.join(setup, 'ownstudio/procedures/capture.blockly');
const GOLDEN = fs.readFileSync(path.join(root, 'app/python/tests/data/capture_sequence.py'), 'utf8');

const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);

const SEQ = '.ownstudio-sequence:not(.lm-mod-hidden)';
const state = () => page.evaluate(sel => {
    const w = document.querySelector(sel);
    return w && { tree: w.dataset.tree, python: w.dataset.python ?? '', problems: JSON.parse(w.dataset.problems || '[]'),
        list: w.querySelector('.ownstudio-sequence-refusals')?.offsetHeight ? w.querySelector('.ownstudio-sequence-refusals').innerText : '',
        panel: w.querySelector('.ownstudio-sequence-python pre')?.innerText ?? '',
        editDisabled: [...w.querySelectorAll('.ownstudio-sequence-bar button')].find(b => b.textContent.startsWith('Edit as Python'))?.disabled };
}, SEQ);

async function command(label) {
    for (let attempt = 0; attempt < 3; attempt++) {
        await page.click('#theia-main-content-panel');
        await page.keyboard.press('F1');
        await page.waitForSelector('.quick-input-widget', { state: 'visible', timeout: 10000 });
        await page.keyboard.type(label);
        await sleep(1000);
        await page.keyboard.press('Enter');
        return;
    }
}

/** A chip of a block, by the block's text and the chip's text; clicked to type into it. */
async function typeInto(blockText, chipText, value) {
    const box = await page.evaluate(([sel, blockText, chipText]) => {
        const block = [...document.querySelectorAll(`${sel} [data-seq-text]`)]
            .find(e => !e.closest('.blocklyFlyout') && e.dataset.seqText === blockText);
        const chip = block && [...block.querySelectorAll(':scope > .ownstudio-chip, :scope > g > .ownstudio-chip, .ownstudio-chip')]
            .find(c => c.closest('[data-seq-text]') === block && c.textContent.replace(/\u00a0/g, ' ').trim() === chipText);
        if (!chip) return undefined;
        const r = chip.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, [SEQ, blockText, chipText]);
    if (!box) throw new Error(`no chip "${chipText}" on "${blockText}"`);
    await page.mouse.click(box.x, box.y);
    await page.waitForSelector('.blocklyHtmlInput', { timeout: 5000 });
    await page.keyboard.press('Control+A');
    await page.keyboard.type(value);
    await page.keyboard.press('Enter');
    await sleep(900);
}

const blockBox = (text, palette = false) => page.evaluate(([sel, text, palette]) => {
    const e = [...document.querySelectorAll(`${sel} [data-seq-text]`)]
        .find(e => !!e.closest('.blocklyFlyout') === palette && e.dataset.seqText === text && !e.closest('.blocklyDragging'));
    if (!e) return undefined;
    const r = e.querySelector(':scope>.blocklyPath').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: +e.dataset.drawnHeight };
}, [SEQ, text, palette]);

/** A block from the palette, dropped after a block of the sequence (as W0's drags). */
async function dropAfter(paletteText, targetText) {
    let s = await blockBox(paletteText, true);
    if (!s) throw new Error(`the palette has no "${paletteText}"`);
    // In a 1280 × 720 window the palette's lower blocks are below its fold: wheel it until the block is in view
    // (a drag that starts outside the window grabs nothing).
    for (let i = 0; i < 12; i++) {
        const bottom = await page.evaluate(sel => document.querySelector(`${sel} .blocklyFlyout`)?.getBoundingClientRect().bottom ?? innerHeight, SEQ);
        if (s.y >= 0 && s.y + s.h <= Math.min(bottom, await page.evaluate(() => innerHeight)) - 8) break;
        await page.mouse.move(s.x + 20, Math.max(20, Math.min(s.y, bottom - 40)));
        await page.mouse.wheel(0, s.y + s.h > bottom ? 150 : -150);
        await sleep(300);
        s = await blockBox(paletteText, true);
    }
    const grab = { x: Math.min(30, s.w / 2), y: s.h / 2 };
    await page.mouse.move(s.x + grab.x, s.y + grab.y);
    await page.mouse.down();
    await page.mouse.move(s.x + grab.x + 10, s.y + grab.y + 10, { steps: 4 });
    await sleep(150);
    const t = await blockBox(targetText);
    if (!t) throw new Error(`the sequence has no "${targetText}"`);
    await page.mouse.move(t.x + grab.x, t.y + t.h + 4 + grab.y, { steps: 16 });
    await sleep(250);
    await page.mouse.up();
    await sleep(1200);
}

// ---- the run ----------------------------------------------------------------------------
await command('New Sequence (Blocks)');
await page.waitForSelector(`${SEQ}.ownstudio-sequence-blocks`, { timeout: 20000 });
// the side and bottom panels folded, as W0's test does, so the blocks and the Python have frame 27's room
for (const [bar, id] of [['#theia-bottom-content-panel .lm-TabBar', 'theia-bottom-content-panel'],
    ['.lm-TabBar.theia-app-left', 'theia-left-content-panel'], ['.lm-TabBar.theia-app-right', 'theia-right-content-panel']]) {
    const open = await page.evaluate(id => { const e = document.getElementById(id); return !!e && e.offsetWidth > 0 && e.offsetHeight > 0 && !e.classList.contains('lm-mod-hidden'); }, id);
    if (open) {
        await page.click(`${bar} .lm-TabBar-tab.lm-mod-current`).catch(() => undefined);
        await sleep(500);
    }
}
if (await page.evaluate(() => { const e = document.getElementById('theia-bottom-content-panel'); return !!e && e.offsetHeight > 0 && !e.classList.contains('lm-mod-hidden'); })) {
    await command('Toggle Bottom Panel');
    await sleep(800);
}
await sleep(2500);
let s = await state();
check('a new sequence is the capture redrawn', s.tree === dump(fromWorkspaceState(JSON.parse(fs.readFileSync(FILE, 'utf8')))) && s.tree.includes('Capture V_LOW1 I_LOW1 around the next step'), s.tree);
check('no refusal', s.problems.length === 0 && s.list === '', JSON.stringify(s.problems));
check('the panel shows the Python the runner is tested with', s.python === GOLDEN && s.panel.trim() === GOLDEN.trim(),
    s.python.slice(0, 300));
await page.screenshot({ path: path.join(out, 'w4-01-capture-blocks.png') });

// a bad value: refused on its chip and in the list; the Python waits
await typeInto('Set reference to 12 V', '12 V', '80 V');
s = await state();
const sentence = "The reference must be between 0 and 70 V (LOW1's rating).";
check('80 V is refused with its sentence', s.problems.length === 1 && s.problems[0].sentence === sentence && s.list.includes(sentence), JSON.stringify(s));
check('the refused chip is red', await page.evaluate(sel => !!document.querySelector(`${sel} .ownstudio-chip-refused`), SEQ));
check('the Python waits and Edit as Python is off', s.python === '' && s.panel.includes('once every value is accepted') && s.editDisabled === true);
await page.screenshot({ path: path.join(out, 'w4-02-refused.png') });
await typeInto('Set reference to 80 V', '80 V', '12 V');
s = await state();
check('put right, the Python is back', s.problems.length === 0 && s.python === GOLDEN);

// a check from the palette, then its tolerance refused and put right
await dropAfter('Check V_LOW1 is 12 V ± 2 %', 'Set reference to 12 V');
s = await state();
check('a check block dropped after the step', s.tree.includes('· Set reference to 12 V\n    · Check V_LOW1 is 12 V ± 2 %'), s.tree);
check('its line of Python', s.python.includes('seq.check("V_LOW1", 12.0, 2.0, relative=True)'), s.python);
await typeInto('Check V_LOW1 is 12 V ± 2 %', '2 %', '0 %');
s = await state();
check('a tolerance of 0 % is refused', s.problems.some(p => p.sentence === 'Type a tolerance above 0, in % or V, for example 2 %.'), JSON.stringify(s.problems));
await typeInto('Check V_LOW1 is 12 V ± 0 %', '0 %', '0.5 V');
s = await state();
check('0.5 V accepted', s.problems.length === 0 && s.python.includes('seq.check("V_LOW1", 12.0, 0.5, relative=False)'), JSON.stringify(s.problems));

// a signal list: a signal the scope does not record is refused; typing two names in one chip adds one
await typeInto('Capture V_LOW1 I_LOW1 around the next step', 'I_LOW1', 'TEMP1');
s = await state();
check('TEMP1 is not captured', s.problems.some(p => p.sentence.startsWith('Capture only what the firmware scope records')), JSON.stringify(s.problems));
await typeInto('Capture V_LOW1 TEMP1 around the next step', 'TEMP1', 'I_LOW1 V_HIGH');
s = await state();
check('the list grew by one chip', s.tree.includes('Capture V_LOW1 I_LOW1 V_HIGH around the next step') && s.problems.length === 0
    && s.python.includes('with seq.capture("V_LOW1", "I_LOW1", "V_HIGH"):'), s.tree);
await page.screenshot({ path: path.join(out, 'w4-03-edited.png') });

// saved, then reloaded
await sleep(1000);
const saved = fromWorkspaceState(JSON.parse(fs.readFileSync(FILE, 'utf8')));
const before = (await state()).tree;
check('the file holds the edited fields', dump(saved) === before && JSON.stringify(saved).includes('"tolerance":"0.5 V"'), dump(saved));
await page.reload();
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
let restored = false;
for (let n = 0; n < 40 && !restored; n++) {
    await sleep(500);
    restored = !!await page.$(`${SEQ}.ownstudio-sequence-blocks`);
}
await sleep(2500);
s = await state();
check('after a reload: the tab, the blocks and the Python', restored && s.tree === before && s.python.includes('seq.check("V_LOW1", 12.0, 0.5'), s?.tree);

// Edit as Python: asked, with the way back
await page.click(`${SEQ} .ownstudio-sequence-bar button:text-is("Edit as Python…")`);
await page.waitForSelector('.dialogOverlay', { timeout: 5000 });
const question = await page.textContent('.dialogOverlay');
check('Edit as Python asks first', question.includes('"Back to blocks"') && question.includes('capture.blockly is removed'), question);
await page.screenshot({ path: path.join(out, 'w4-04-edit-as-python.png') });
await page.click('.dialogOverlay .theia-button.main');
await sleep(2500);
const py = path.join(setup, 'ownstudio/procedures/capture.py');
const text = fs.existsSync(py) ? fs.readFileSync(py, 'utf8') : '';
check('capture.py is the person\'s now', text.startsWith('# Made from capture.blockly with "Edit as Python"') && text.includes('seq.check("V_LOW1", 12.0, 0.5, relative=False)'), text.slice(0, 200));
check('capture.blockly is gone and its tab closed', !fs.existsSync(FILE) && !await page.$(SEQ));
check('capture.py is open in the editor', await page.evaluate(() => [...document.querySelectorAll('.lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel')].some(e => e.textContent === 'capture.py')));
await page.screenshot({ path: path.join(out, 'w4-05-python-file.png') });

results.pass = results.failures.length === 0;
console.log(JSON.stringify(results, null, 1));
await Promise.race([app.close(), sleep(3000)]);     // disconnecting sometimes hangs once the test is done
process.exit(results.pass ? 0 : 1);
