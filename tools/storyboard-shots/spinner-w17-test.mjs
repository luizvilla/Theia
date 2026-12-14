// SPDX-License-Identifier: LGPL-2.1-only
// W17 (#121): while OwnStudio waits, the OwnTech logo lights its rays where a turning arc was.
//
// The start-up screen: the window is loaded again with its script held back a few seconds, so the start-up
// screen stays; the logo must be there, lighting (a ray's opacity changes between two looks), as big as the empty editor area's logo (min(36vw, 260 px)), and
// Theia's arc (the preload's ::after glyph) gone. The status bar while flashing: Board › Build and flash on
// the fake Twist (fake PlatformIO and mcumgr); while the status bar says it flashes, its icon must be the logo,
// lighting, the size of the codicon it replaces, in the status bar's colour, with no glyph and no turn. In
// both places, reduced motion shows the whole logo still. And nowhere in the window does anything turn.
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 run.sh <port> <setup copy> tools/storyboard-shots/spinner-w17-test.mjs <setup copy> <output folder>
// (the fake Twist only: never a real board; nothing here powers anything).
import fs from 'node:fs';
import path from 'node:path';
import { connect, waitForWindow, sleep, chooseMenu } from './cdp.mjs';

const [port, , shots = '/tmp/w17'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
await app.send('Page.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(3000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const waitFor = async (expression, timeout = 15000, every = 150) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(every)) {
        const value = await app.evaluate(expression).catch(() => undefined);
        if (value) { return value; }
    }
    return undefined;
};
const png = async (name, clip) => {
    const params = { format: 'png', ...(clip ? { clip: { ...clip, scale: 3 } } : {}) };
    fs.writeFileSync(path.join(shots, name), Buffer.from((await app.send('Page.captureScreenshot', params)).result.data, 'base64'));
};
const reducedMotion = on => app.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] });

/** What a waiting element shows: its logo (rays' opacities, size, colours), its own glyph and turn. */
const look = selector => app.evaluate(`(() => {
    const host = document.querySelector(${JSON.stringify(selector)});
    if (!host) { return null; }
    const logo = host.querySelector(':scope > svg.ownstudio-spinner');
    const style = getComputedStyle(host), before = getComputedStyle(host, '::before'), after = getComputedStyle(host, '::after');
    const box = (logo ?? host).getBoundingClientRect();
    const rays = logo ? [...logo.querySelectorAll('.rays polygon')] : [];
    return {
        logo: !!logo,
        rays: rays.map(p => +getComputedStyle(p).opacity),
        raysShown: logo ? getComputedStyle(logo.querySelector('.rays')).display !== 'none' : false,
        base: logo ? +getComputedStyle(logo.querySelector('.base')).opacity : null,
        running: logo ? logo.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length : 0,
        width: box.width, height: box.height, x: box.x, y: box.y,
        fill: logo ? getComputedStyle(logo).fill : null, color: style.color,
        glyph: [before.content, after.content].filter(c => c && c !== 'none' && c !== 'normal' && c !== '""'),
        turn: [style.animationName, before.animationName, after.animationName].filter(n => n && n !== 'none'),
    };
})()`);

/** Everything in the window that turns or shows a waiting glyph (an arc), whatever its class. */
const TURNING = `(() => {
    const NAMES = /^(theia-preload-rotate|codicon-spin|fa-spin|theia-spin|spin)$/;
    const SPINNING = '.fa-spin,.fa-pulse,.fa-spinner,.codicon-loading,.codicon-modifier-spin,.codicon-tree-item-loading,.theia-animation-spin';
    const found = [];
    for (const e of document.querySelectorAll('*')) {
        if (e.closest('svg.ownstudio-spinner')) { continue; }
        for (const pseudo of [null, '::before', '::after']) {
            const s = getComputedStyle(e, pseudo);
            const turning = s.animationName.split(',').some(n => NAMES.test(n.trim()));
            const glyph = pseudo && e.matches(SPINNING) && s.content !== 'none' && s.content !== 'normal';
            const preloadArc = pseudo === '::after' && e.classList.contains('theia-preload') && s.content !== 'none' && s.content !== 'normal';
            if (turning || glyph || preloadArc) { found.push((e.className?.baseVal ?? e.className) + (pseudo ?? '') + ' ' + s.animationName + ' ' + s.content); }
        }
    }
    return found;
})()`;
const lit = async selector => {
    const a = await look(selector);
    await sleep(140);
    const b = await look(selector);
    return { a, b, changed: !!a && !!b && a.rays.length > 0 && a.rays.some((o, i) => Math.abs(o - b.rays[i]) > 0.05) };
};

// 1. The start-up screen: the window again, its script held back 5 s.
await app.send('Fetch.enable', { patterns: [{ urlPattern: '*bundle.js*', requestStage: 'Request' }] });
let held = 0;
app.on('Fetch.requestPaused', e => { held++; setTimeout(() => app.send('Fetch.continueRequest', { requestId: e.requestId }), 5000); });
await app.send('Page.reload', { ignoreCache: true });
const preload = await waitFor(`!!document.querySelector('.theia-preload') && [...document.styleSheets].some(s => /bundle\\.css/.test(s.href ?? ''))`, 10000, 50);
await sleep(300);
console.log(`     start-up screen held: ${held ? 'yes (script held back)' : 'no (caught while loading)'}`);
check(!!preload, 'the start-up screen is shown while the window loads');
let s = await lit('.theia-preload');
check(s.a?.logo, 'start-up screen: the OwnTech logo is there');
check(s.changed, `start-up screen: the logo lights its rays (opacities ${s.a?.rays.map(o => o.toFixed(2))} then ${s.b?.rays.map(o => o.toFixed(2))})`);
{ const want = Math.min(0.36 * await app.evaluate(`innerWidth`), 260); check(s.a && Math.abs(s.a.width - want) < 1 && Math.abs(s.a.height - want) < 1, `start-up screen: the logo is ${want.toFixed(0)} px, as the empty editor area's (${s.a?.width}×${s.a?.height})`); }
check(s.a && !s.a.glyph.length && !s.a.turn.length, `start-up screen: no arc drawn, nothing turns (glyph ${s.a?.glyph}, turn ${s.a?.turn})`);
check(s.a && s.a.fill === s.a.color, `start-up screen: the logo is in the screen's text colour (${s.a?.fill} / ${s.a?.color})`);
check(s.a && Math.abs(s.a.base - 0.22) < 0.01, `start-up screen: the whole logo dim underneath (${s.a?.base})`);
await png('w17-01-start-up.png');
if (s.a) { await png('w17-01b-start-up-logo.png', { x: s.a.x - 24, y: s.a.y - 24, width: 120, height: 120 }); }
await reducedMotion(true);
await sleep(200);
s = await lit('.theia-preload');
check(s.a?.logo && !s.changed && !s.a.raysShown && s.a.base === 1, `start-up screen, reduced motion: the whole logo, still (base ${s.a?.base}, rays shown ${s.a?.raysShown})`);
await png('w17-02-start-up-reduced-motion.png');
await reducedMotion(false);
await app.send('Fetch.disable');
await waitForWindow(app, 90000);
await sleep(4000);

// 2. The status bar while flashing: Build and flash on the fake Twist.
const FLASHING = `(() => { const e = [...document.querySelectorAll('#theia-statusBar .element')].find(e => /Flashing|Running on the board/.test(e.textContent));
    return e ? e.id || true : false; })()`;
check(await chooseMenu(app, 'Board', 'Build and flash'), 'Board › Build and flash (fake PlatformIO and mcumgr)');
if (await waitFor(`!!document.querySelector('.dialogOverlay .theia-button.main')`, 5000)) {
    await app.clickOn('.dialogOverlay .theia-button.main');
}
const during = await waitFor(FLASHING, 120000, 100);
check(!!during, 'the status bar says the board is being flashed');
const element = `#theia-statusBar .element:has(.ownstudio-spinner-host), #theia-statusBar .element:has(.fa-spin)`;
const text = await app.evaluate(`document.querySelector(${JSON.stringify(element)})?.textContent ?? ''`);
check(/Flashing…/.test(text), `the status bar says "Flashing…" while it uploads (${text})`);
const icon = `#theia-statusBar .element :is(.ownstudio-spinner-host, .fa-spin)`;
s = await lit(icon);
check(s.a?.logo, 'status bar: the OwnTech logo is the icon');
check(s.changed, `status bar: the logo lights its rays (opacities ${s.a?.rays.map(o => o.toFixed(2))} then ${s.b?.rays.map(o => o.toFixed(2))})`);
check(s.a && Math.abs(s.a.width - 14) < 1 && Math.abs(s.a.height - 14) < 1, `status bar: the logo is 14 px, the codicon's size (${s.a?.width}×${s.a?.height})`);
check(s.a && !s.a.glyph.length && !s.a.turn.length, `status bar: no arc drawn, nothing turns (glyph ${s.a?.glyph}, turn ${s.a?.turn})`);
check(s.a && s.a.fill === s.a.color, `status bar: the logo is in the status bar's colour (${s.a?.fill} / ${s.a?.color})`);
const turning = await app.evaluate(TURNING);
check(!turning.length, `nothing else in the window turns or shows an arc (${turning.slice(0, 4).join(' | ')})`);
const bar = await app.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(element)})?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);
await png('w17-03-status-bar-flashing.png');
if (bar) { await png('w17-03b-status-bar-logo.png', { x: bar.x - 8, y: bar.y - 4, width: bar.width + 16, height: bar.height + 8 }); }
await reducedMotion(true);
await sleep(200);
s = await lit(icon);
check(s.a?.logo && !s.changed && !s.a.raysShown && s.a.base === 1, `status bar, reduced motion: the whole logo, still (base ${s.a?.base}, rays shown ${s.a?.raysShown})`);
if (bar) { await png('w17-04-status-bar-reduced-motion.png', { x: bar.x - 8, y: bar.y - 4, width: bar.width + 16, height: bar.height + 8 }); }
await reducedMotion(false);
check(!!await waitFor(`!document.querySelector('#theia-statusBar .ownstudio-spinner, #theia-statusBar .fa-spin')`, 90000, 300), 'after the upload, the status bar logo is gone');
await png('w17-05-after-upload.png');

check(!exceptions.length, `no exceptions in the window (${exceptions.slice(0, 3).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
