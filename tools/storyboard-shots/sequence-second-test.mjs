// SPDX-License-Identifier: LGPL-2.1-only
// #120: a second sequence draws its blocks as the first does.
//
// At W10's bench session, with the capture's tab open, "New sequence" made capture-2, whose tab showed its
// steps as plain rows of text: no shapes, no colours. This opens capture, then capture-2 the same way, and
// checks in each tab that every step and level is drawn: its shape has a size, and the screen shows the
// shape's own colour inside it (a pixel of the screenshot, right of the text); also after going back to the
// first tab.
//
// Usage: run.sh <port> <setup copy> tools/storyboard-shots/sequence-second-test.mjs <setup copy> <output folder>
import { createRequire } from 'module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));

const [port, setup, out = '/tmp/seq-120'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = { steps: [], failures: [] };
const fail = text => { results.failures.push(text); console.error('FAIL', text); };
const check = (name, ok, detail) => { results.steps.push({ name, ok }); if (!ok) fail(`${name}${detail ? `: ${detail}` : ''}`); };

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

/**
 * The blocks of the shown sequence (not its palette): each one's shape box, its fill, and the colour the
 * screen shows inside the shape, 7 px in from its top left corner (past the coloured edge, before the icon:
 * no text there). Only blocks whose point is in view, over the blocks' own drawing, are looked at.
 */
async function drawnBlocks() {
    const blocks = await page.evaluate(sel => [...document.querySelectorAll(`${sel} [data-seq-kind]`)]
        .filter(g => !g.closest('.blocklyFlyout'))
        .map(g => {
            const shape = g.querySelector(':scope > .blocklyPath');
            const r = shape.getBoundingClientRect();
            const [px, py] = [r.x + 7, r.y + 4];
            const hit = document.elementFromPoint(px, py);
            return { text: g.dataset.seqText, kind: g.dataset.seqKind, fill: shape.getAttribute('fill'), px, py,
                x: r.x, y: r.y, w: r.width, h: r.height, filter: getComputedStyle(shape).filter,
                inView: !!hit && hit.closest('svg.blocklySvg') === g.closest('svg.blocklySvg') };
        }), SEQ);
    const png = (await page.screenshot()).toString('base64');
    const colours = await page.evaluate(async ([png, points]) => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const scale = img.width / innerWidth;
        return points.map(([x, y]) => [...ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3)]);
    }, [png, blocks.map(b => [b.px, b.py])]);
    return blocks.map((b, i) => ({ ...b, seen: colours[i] }));
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 12);

async function checkDrawn(tab) {
    const blocks = await drawnBlocks();
    const steps = blocks.filter(b => b.kind !== 'seq');
    check(`${tab}: its blocks are there`, steps.length >= 4, JSON.stringify(blocks.map(b => b.text)));
    const flat = blocks.filter(b => !(b.w > 20 && b.h > 10));
    check(`${tab}: every block's shape has a size`, flat.length === 0, JSON.stringify(flat));
    // ask is see-through on purpose; the others show their fill
    const looked = blocks.filter(b => b.kind !== 'ask' && b.inView);
    check(`${tab}: most blocks are in view`, looked.length >= 4, JSON.stringify(blocks.map(b => [b.text, b.inView])));
    const unseen = looked.filter(b => !near(b.seen, rgb(b.fill)))
        .map(b => `${b.text} (${b.kind}): fill ${b.fill}, seen rgb(${b.seen}), filter ${b.filter}`);
    check(`${tab}: every block shows its colour on the screen`, unseen.length === 0, unseen.join('; '));
}

/** The Generated Python panel covers the blocks' right side: hidden, so the whole sequence is in view. */
async function hidePython() {
    const button = `${SEQ} .ownstudio-sequence-bar button:text-is("Hide the Python")`;
    if (await page.$(button)) {
        await page.click(button);
        await sleep(800);
    }
}

// ---- the run ----------------------------------------------------------------------------
await command('New Sequence (Blocks)');
await page.waitForSelector(`${SEQ}.ownstudio-sequence-blocks`, { timeout: 20000 });
await sleep(2500);
await hidePython();
check('the first sequence is capture', await currentTab() === 'capture', await currentTab());
await checkDrawn('capture');
await page.screenshot({ path: path.join(out, 'seq-120-01-capture.png') });

// as at the bench: capture's tab stays open, a new sequence is made
await command('New Sequence (Blocks)');
for (let n = 0; n < 40 && await currentTab() !== 'capture-2'; n++) {
    await sleep(500);
}
await page.waitForSelector(`${SEQ}.ownstudio-sequence-blocks`, { timeout: 20000 });
await sleep(2500);
await hidePython();
check('the second sequence is capture-2', await currentTab() === 'capture-2' && fs.existsSync(path.join(setup, 'ownstudio/procedures/capture-2.blockly')),
    await currentTab());
await checkDrawn('capture-2');
await page.screenshot({ path: path.join(out, 'seq-120-02-capture-2.png') });

// back to the first tab: still drawn
await page.click('#theia-main-content-panel .lm-TabBar-tab:has(.lm-TabBar-tabLabel:text-is("capture"))');
await sleep(1500);
check('capture is shown again', await currentTab() === 'capture', await currentTab());
await checkDrawn('capture, shown again');
await page.screenshot({ path: path.join(out, 'seq-120-03-capture-again.png') });

results.pass = results.failures.length === 0;
console.log(JSON.stringify(results, null, 1));
await Promise.race([app.close(), sleep(3000)]);     // disconnecting sometimes hangs once the test is done
process.exit(results.pass ? 0 : 1);
