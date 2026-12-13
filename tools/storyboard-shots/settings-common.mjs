// SPDX-License-Identifier: LGPL-2.1-only
// What slice 3b's window tests share (settings-3b-test.sh): checks, waits, a hand's click, the setup's git.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { sleep } from './cdp.mjs';

export function helpers(app, setup) {
    let failures = 0;
    const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
    const save = async name => { if (process.env.SHOT_DIR) { fs.writeFileSync(`${process.env.SHOT_DIR}/${name}.png`, await app.screenshot()); } };
    const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' });
    const read = file => fs.readFileSync(path.join(setup, file), 'utf8');
    /** The setup's own line, newest first (a Core update's merged commits are not its dots). */
    const dots = () => git('log', '--first-parent', '--format=%s').trim().split('\n');
    /** Waits until the expression gives something truthy; returns it (or the last value). */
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
    /** Python with this checkout's package, in the test's environment (the stand-in GitHub). */
    const python = code => execFileSync(process.env.OWNSTUDIO_PYTHON || 'python3', ['-c', code], { encoding: 'utf8', env: process.env }).trim();
    const text = selector => app.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? ''`);
    const done = () => { console.log(failures ? `${failures} failed` : 'all passed'); return failures; };
    return { check, save, git, read, dots, until, press, python, text, done };
}
