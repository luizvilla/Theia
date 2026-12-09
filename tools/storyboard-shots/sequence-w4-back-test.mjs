// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W4 (#90), round 4: "Back to blocks" (decision log note on Q289).
//
// A new sequence (the capture) is made a Python file with "Edit as Python". Its editor offers
// "Back to blocks". A line that is not a block call (print) keeps the file Python: the message names
// the line and the cursor goes to it. Put right by hand, with a longer wait and a comment, and not
// saved: "Back to blocks" asks, then capture.blockly is back in place of capture.py, with the wait
// typed by hand (250 ms) in its chip and in the Generated Python.
//
// Usage: run.sh <port> <setup copy> tools/storyboard-shots/sequence-w4-back-test.mjs <setup copy> <output folder>
import { createRequire } from 'module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const { dump, fromWorkspaceState } = await import(path.join(root, 'app/packages/ownstudio-core/lib/common/sequence.js'));

const [port, setup, out = '/tmp/w4-back'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = { steps: [], failures: [] };
const fail = text => { results.failures.push(text); console.error('FAIL', text); };
const check = (name, ok, detail) => { results.steps.push({ name, ok }); if (!ok) fail(`${name}${detail ? `: ${detail}` : ''}`); };
const BLOCKLY = path.join(setup, 'ownstudio/procedures/capture.blockly');
const PY = path.join(setup, 'ownstudio/procedures/capture.py');
for (const f of [BLOCKLY, PY]) fs.rmSync(f, { force: true });

const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);

const SEQ = '.ownstudio-sequence:not(.lm-mod-hidden)';
async function command(label) {
    await page.click('#theia-main-content-panel');
    await page.keyboard.press('F1');
    await page.waitForSelector('.quick-input-widget', { state: 'visible', timeout: 10000 });
    await page.keyboard.type(label);
    await sleep(1000);
    await page.keyboard.press('Enter');
}
const currentTab = () => page.evaluate(() => [...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel')]
    .map(e => e.textContent).join(','));
/** The editor tab's toolbar item "Back to blocks". */
const BACK = '#theia-main-content-panel .lm-TabBar-toolbar .item:has-text("Back to blocks")';
/** Line `n` of the editor replaced by `text` (typed in, not saved). */
async function replaceLine(n, text) {
    await page.click('#theia-main-content-panel .monaco-editor .view-lines');
    await page.keyboard.press('Control+G');
    await page.waitForSelector('.quick-input-widget', { state: 'visible', timeout: 5000 });
    await page.keyboard.type(String(n));
    await page.keyboard.press('Enter');
    await sleep(300);
    await page.keyboard.press('Home');
    await page.keyboard.press('Home');      // column 1, past the indent
    await page.keyboard.press('Shift+End');
    await page.keyboard.insertText(text);
    await sleep(300);
}
const notifications = () => page.evaluate(() => [...document.querySelectorAll('.theia-notification-message')].map(e => e.innerText).join('\n'));
const cursorLine = () => page.evaluate(() => /Ln (\d+)/.exec(document.querySelector('#theia-statusBar')?.innerText ?? '')?.[1]);

// a sequence, then its Python
await command('Lab: New Sequence (Blocks)');
await page.waitForSelector(`${SEQ}.ownstudio-sequence-blocks`, { timeout: 30000 });
await sleep(1500);
await page.click(`${SEQ} .ownstudio-sequence-bar button:text-is("Edit as Python…")`);
await page.waitForSelector('.dialogOverlay', { timeout: 5000 });
const question = await page.textContent('.dialogOverlay');
check('Edit as Python says the way back', question.includes('"Back to blocks"') && !question.includes('one way'), question);
await page.click('.dialogOverlay .theia-button.main');
await sleep(3000);
check('capture.py is open in place of the blocks', await currentTab() === 'capture.py' && fs.existsSync(PY) && !fs.existsSync(BLOCKLY));
const edited = fs.readFileSync(PY, 'utf8');
check('the file says how it goes back', edited.startsWith('# Made from capture.blockly with "Edit as Python": this file is yours to edit. "Back to blocks"'), edited.split('\n')[0]);
check("the editor offers Back to blocks", await page.isVisible(BACK));
check('line 17 is the wait', edited.split('\n')[16] === '        seq.wait(0.08)', edited.split('\n')[16]);

// a line that is not a block keeps the file Python, named and shown
await replaceLine(17, '        print("probe")');
await page.click(BACK);
await sleep(1500);
let note = await notifications();
check('a print line is refused with its number', note.includes('capture.py stays Python. Line 17 is not a block: print("probe")'), note);
check('the cursor goes to that line', await cursorLine() === '17', await cursorLine());
check('no dialog, the file stays', !await page.$('.dialogOverlay') && fs.existsSync(PY) && !fs.existsSync(BLOCKLY));
await page.screenshot({ path: path.join(out, 'w4-20-refused.png') });
await page.evaluate(() => document.querySelectorAll('.theia-notification-list-item .codicon-close, .theia-notification-list-item .clear-all')
    .forEach(b => b.click()));

// put right by hand, unsaved, with a comment: back to blocks
await replaceLine(17, '        seq.wait(0.25)  # longer, to settle');
await page.click(BACK);
await page.waitForSelector('.dialogOverlay', { timeout: 5000 });
const ask = await page.textContent('.dialogOverlay');
check('Back to blocks asks first', ask.includes('becomes capture.blockly again') && ask.includes('Comments are not kept'), ask);
await page.screenshot({ path: path.join(out, 'w4-21-back-asks.png') });
await page.click('.dialogOverlay .theia-button.main');
await page.waitForSelector(`${SEQ}.ownstudio-sequence-blocks`, { timeout: 30000 });
await sleep(2500);
check('capture.blockly is back in place of capture.py', fs.existsSync(BLOCKLY) && !fs.existsSync(PY));
const tree = fs.existsSync(BLOCKLY) ? dump(fromWorkspaceState(JSON.parse(fs.readFileSync(BLOCKLY, 'utf8')))) : '';
check('the wait typed by hand is in its chip', tree.includes('Wait 250 ms') && tree.includes('Set reference to 10 V'), tree);
const python = await page.evaluate(sel => document.querySelector(sel)?.dataset.python ?? '', SEQ);
check('and in the Generated Python', python.includes('seq.wait(0.25)') && !python.includes('longer, to settle'), python);
check('the blocks tab is the current one, no editor left', await currentTab() === 'capture'
    && !await page.evaluate(() => [...document.querySelectorAll('.lm-TabBar-tabLabel')].some(e => e.textContent === 'capture.py')));
// the side and bottom panels folded for the picture, as the round 3 test does, so the blocks have room
for (const [bar, id] of [['.lm-TabBar.theia-app-left', 'theia-left-content-panel'], ['.lm-TabBar.theia-app-right', 'theia-right-content-panel']]) {
    if (await page.evaluate(id => { const e = document.getElementById(id); return !!e && e.offsetWidth > 0 && !e.classList.contains('lm-mod-hidden'); }, id)) {
        await page.click(`${bar} .lm-TabBar-tab.lm-mod-current`).catch(() => undefined);
        await sleep(500);
    }
}
if (await page.evaluate(() => { const e = document.getElementById('theia-bottom-content-panel'); return !!e && e.offsetHeight > 0 && !e.classList.contains('lm-mod-hidden'); })) {
    await command('Toggle Bottom Panel');
    await sleep(800);
}
await sleep(1500);
await page.screenshot({ path: path.join(out, 'w4-22-back-to-blocks.png') });

results.pass = results.failures.length === 0;
console.log(JSON.stringify(results, null, 1));
await Promise.race([app.close(), sleep(3000)]);
process.exit(results.pass ? 0 : 1);
