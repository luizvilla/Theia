// SPDX-License-Identifier: LGPL-2.1-only
// A small Chrome DevTools Protocol client for driving OwnStudio's window (no dependencies).
/** Attaches to the app's page, or to another target (a webview's frame) by its id. */
export async function connect(port, targetId) {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const page = targetId ? targets.find(t => t.id === targetId) : targets.find(t => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const listeners = new Map();
    ws.onmessage = e => {
        const m = JSON.parse(e.data);
        if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
        else if (m.method && listeners.has(m.method)) { for (const listener of listeners.get(m.method)) listener(m.params); }
    };
    await new Promise(r => ws.onopen = r);
    const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async expression => {
        const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (m.result?.exceptionDetails) { throw new Error(m.result.exceptionDetails.exception?.description ?? 'evaluate failed'); }
        return m.result?.result?.value;
    };
    const click = async (x, y) => {
        for (const type of ['mousePressed', 'mouseReleased']) {
            await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        }
    };
    /** Clicks the centre of the first element matching a CSS selector; false if there is none. */
    const clickOn = async selector => {
        const box = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null;
            const r = e.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
        if (!box) { return false; }
        await click(box.x, box.y);
        return true;
    };
    /** Double-clicks the centre of the first matching element, with the same CDP events as a user. */
    const doubleClickOn = async selector => {
        const box = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null;
            const r = e.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
        if (!box) { return false; }
        for (const clickCount of [1, 2]) {
            for (const type of ['mousePressed', 'mouseReleased']) {
                await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount });
            }
        }
        return true;
    };
    const screenshot = async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64');
    const on = (method, listener) => {
        const found = listeners.get(method) ?? [];
        found.push(listener); listeners.set(method, found);
    };
    return { send, evaluate, click, clickOn, doubleClickOn, screenshot, on, close: () => ws.close() };
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Waits until the window of 2.0 is built: the three icon bars and the timeline are there. */
export async function waitForWindow(app, timeoutMs = 60000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const ready = await app.evaluate(`!!document.querySelector('#ownstudio\\\\.timeline') && !!document.body.dataset.ownstudioWorkbench`).catch(() => false);
        if (ready) { return; }
        await sleep(500);
    }
    throw new Error('the window did not come up');
}

/** What the window shows now, read from the DOM. */
export const STATE = `(() => {
    const cur = sel => [...document.querySelectorAll(sel)].map(t => t.title || t.getAttribute('title') || t.textContent.trim());
    const tabId = t => (t.id || '').replace(/^shell-tab-/, '');
    const current = side => { const t = document.querySelector('.lm-TabBar.theia-app-' + side + ' .lm-TabBar-content .lm-TabBar-tab.lm-mod-current'); return t ? tabId(t) : null; };
    const bottom = document.querySelector('#theia-bottom-content-panel .lm-TabBar-tab.lm-mod-current');
    const main = document.querySelector('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current');
    const visible = id => { const e = document.getElementById(id); return !!e && e.offsetWidth > 0 && e.offsetHeight > 0; };
    const mainId = main ? tabId(main) : null;
    const lines = mainId && document.getElementById(mainId)?.querySelector('.monaco-editor .lines-content');
    const canvas = document.getElementById('ownstudio.canvas')?.querySelector('.ownstudio-canvas');
    const inspector = document.getElementById('ownstudio.inspector')?.querySelector('[data-inspector-selection]');
    const buildOutput = document.getElementById('outputView')?.innerText?.split('\\n').filter(Boolean).slice(-8) ?? [];
    return {
        workbench: document.body.dataset.ownstudioWorkbench,
        left: current('left'), right: current('right'),
        bottom: bottom ? tabId(bottom) : null,
        main: mainId,
        centreScroll: lines ? lines.style.top : null,
        leftTabs: [...document.querySelectorAll('.lm-TabBar.theia-app-left .lm-TabBar-content .lm-TabBar-tab')].map(tabId),
        rightTabs: [...document.querySelectorAll('.lm-TabBar.theia-app-right .lm-TabBar-content .lm-TabBar-tab')].map(tabId),
        bottomTabs: [...document.querySelectorAll('#theia-bottom-content-panel .lm-TabBar-tab')].map(t => t.querySelector('.lm-TabBar-tabLabel')?.textContent),
        canvasTint: document.getElementById('ownstudio.canvas')?.dataset.workbench ?? null,
        canvasLevel: canvas?.dataset.canvasLevel ?? null,
        canvasSelection: canvas?.dataset.selectedBlock || null,
        inspectorSelection: inspector?.dataset.inspectorSelection || null,
        canvasFirmware: document.getElementById('ownstudio.canvas')?.querySelector('.ownstudio-node-firmware')?.textContent || null,
        codeToolbar: [...document.querySelectorAll('[id^="toolbar.ownstudio.setup."]')]
            .map(e => ({ text: e.textContent?.trim(), x: e.getBoundingClientRect().x })).sort((a, b) => a.x - b.x).map(e => e.text).filter(Boolean),
        buildOutput,
        timeline: visible('ownstudio.timeline'),
        leftOpen: visible('theia-left-content-panel'), rightOpen: visible('theia-right-content-panel'), bottomOpen: visible('theia-bottom-content-panel'),
        status: cur('#theia-statusBar .element').slice(0, 12),
        titleBar: getComputedStyle(document.querySelector('#theia-top-panel') || document.body).backgroundColor,
    };
})()`;

/** Drops a part from the Parts panel onto the canvas at a fraction of its size with hand-built DragEvents. Fast for frames, but it skips Chromium's drop effect: it passed while a real drag failed (F1). real-drag-test.mjs drags as a user does. */
export async function dropPart(app, part, fx = 0.5, fy = 0.5) {
    return app.evaluate(`(() => {
        const src = document.querySelector('#ownstudio\\\\.parts [data-part="${part}"]');
        const cv = document.querySelector('#ownstudio\\\\.canvas .ownstudio-canvas');
        if (!src || !cv) { return null; }
        const r = cv.getBoundingClientRect();
        const dt = new DataTransfer();
        src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
        const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.x + r.width * ${fx}, clientY: r.y + r.height * ${fy} };
        cv.dispatchEvent(new DragEvent('dragover', at));
        cv.dispatchEvent(new DragEvent('drop', at));
        src.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
        return true;
    })()`);
}

/** Drags a wire from one port to another with the mouse; returns the number of wires after. */
export async function wire(app, [nodeA, portA], [nodeB, portB]) {
    const centre = (node, port) => app.evaluate(`(() => {
        const h = document.querySelector('.react-flow__node[data-id="${node}"] .react-flow__handle[data-handleid="${port}"]');
        const r = h.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const a = await centre(nodeA, portA);
    const b = await centre(nodeB, portB);
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y });
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 12; i++) {
        await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x + (b.x - a.x) * i / 12, y: a.y + (b.y - a.y) * i / 12, button: 'left', buttons: 1 });
    }
    await sleep(100);
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(400);
    return app.evaluate(`document.querySelectorAll('#ownstudio\\\\.canvas .react-flow__edge').length`);
}

/**
 * Chooses a menu item as a hand does: opens the top menu, then moves onto each label and clicks it
 * (Lumino picks the active item on mouse movement). True when every label was found.
 */
export async function chooseMenu(app, top, ...labels) {
    await app.send('Page.bringToFront');
    const index = await app.evaluate(`[...document.querySelectorAll('#theia-top-panel .lm-MenuBar-item')].findIndex(e => e.textContent.trim() === ${JSON.stringify(top)}) + 1`);
    if (!index) { return false; }
    await app.clickOn(`#theia-top-panel .lm-MenuBar-item:nth-child(${index})`);
    await sleep(400);
    for (const label of labels) {
        const at = await app.evaluate(`(() => { const e = [...document.querySelectorAll('.lm-Menu .lm-Menu-item')].reverse()
            .find(e => e.querySelector('.lm-Menu-itemLabel')?.textContent === ${JSON.stringify(label)} && !e.classList.contains('lm-mod-disabled'));
            if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        if (!at) {
            await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            return false;
        }
        await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
        await sleep(300);
        await app.click(at.x, at.y);
        await sleep(500);
    }
    return true;
}

/**
 * Board › Build and flash on the fake board, then waits until the status bar says "firmware matches". A Timing check
 * starts only on a board that runs the setup's last build (timingRefusal), so a test that edits the code flashes it
 * first. Needs OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD=1: the fake upload then leaves its mark in the setup and the fake
 * board reports the setup's build. Returns the status bar's firmware words, or '' when the flash did not happen.
 */
export async function buildAndFlash(app, setup, timeoutMs = 90000) {
    const { statSync } = await import('node:fs');
    const mark = `${setup}/.pio/ownstudio/storyboard-flashed`;
    const flashedAt = () => { try { return statSync(mark).mtimeMs; } catch { return 0; } };
    const before = flashedAt();
    await app.evaluate(`document.querySelectorAll('.theia-notification-list-item .codicon-close').forEach(b => b.click()); true`);
    if (!await chooseMenu(app, 'Board', 'Build and flash')) { return ''; }
    const end = Date.now() + timeoutMs;
    while (flashedAt() === before) {
        if (Date.now() > end) { return ''; }
        await sleep(300);
    }
    const words = `[...document.querySelectorAll('#theia-statusBar .element')].map(e => e.textContent.trim()).find(t => /firmware/.test(t)) ?? ''`;
    for (; Date.now() < end; await sleep(300)) {
        const text = await app.evaluate(words).catch(() => '');
        if (/firmware matches/.test(text)) { return text; }
    }
    return '';
}
