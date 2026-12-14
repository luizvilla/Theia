// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LOGOMARK_ARMS, LOGOMARK_RAYS, ownTechSpinnerSvg } from './owntech-spinner.js';

const at = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const points = (list: string) => list.trim().split(/\s+/).map(Number);
const area = (list: string) => {
    const p = points(list);
    let twice = 0;
    for (let i = 0; i < p.length; i += 2) {
        const j = (i + 2) % p.length;
        twice += p[i] * p[j + 1] - p[j] * p[i + 1];
    }
    return Math.abs(twice) / 2;
};

test('W17: the spinner\'s arms are the logomark\'s, as branding/logos/logomark.svg draws them', () => {
    const svg = fs.readFileSync(at('../../branding/logos/logomark.svg'), 'utf8');
    // The file closes each polygon on its first point again.
    const arms = [...svg.matchAll(/<polygon points="([^"]+)"/g)].map(m => m[1].split(' ').slice(0, -2).join(' '));
    assert.deepEqual(LOGOMARK_ARMS, arms);
});

test('W17: each arm is exactly its two rays (cut along the mitre)', () => {
    // The file's arms are the top right, bottom left, bottom right and top left ones; the rays go clockwise from the top.
    const raysOf = [[0, 1], [4, 5], [2, 3], [6, 7]];
    LOGOMARK_ARMS.forEach((arm, i) => {
        const rays = raysOf[i].reduce((sum, r) => sum + area(LOGOMARK_RAYS[r]), 0);
        assert.ok(Math.abs(rays - area(arm)) < 1, `arm ${i}: ${area(arm)} vs its rays ${rays}`);
    });
});

test('W17: the start-up screen\'s template is the spinner, unchanged', () => {
    const template = fs.readFileSync(at('../../../../applications/electron/resources/preload.html'), 'utf8');
    assert.ok(template.includes(ownTechSpinnerSvg()), 'applications/electron/resources/preload.html holds ownTechSpinnerSvg()');
    const pck = JSON.parse(fs.readFileSync(at('../../../../applications/electron/package.json'), 'utf8'));
    assert.equal(pck.theia.generator.config.preloadTemplate, './resources/preload.html');
});

test('W17: the spinner is the dim logo in one piece under eight rays, in currentColor (no colour of its own)', () => {
    const svg = ownTechSpinnerSvg();
    assert.equal((svg.match(/<g class="base">(.*?)<\/g>/)?.[1].match(/<polygon/g) ?? []).length, 4);
    assert.deepEqual([...svg.matchAll(/class="(r\d)"/g)].map(m => m[1]), ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']);
    assert.ok(!/fill=|style=/.test(svg));
});

test('W17: the rays light at an even beat and the lit total never dips or flashes (spinner.css)', () => {
    const css = fs.readFileSync(at('../../src/browser/style/spinner.css'), 'utf8');
    const period = Number(css.match(/animation: ownstudio-spinner-ray ([\d.]+)s linear infinite/)?.[1]);
    assert.equal(period, 1.6);
    const frames = [...(css.match(/@keyframes ownstudio-spinner-ray \{([\s\S]*?)\n\}/)?.[1] ?? '').matchAll(/([\d.%, ]+)\{ opacity: ([\d.]+); \}/g)]
        .flatMap(m => m[1].split(',').map(k => [parseFloat(k) / 100, Number(m[2])] as const)).sort((a, b) => a[0] - b[0]);
    assert.deepEqual(frames, [[0, 0], [0.125, 1], [0.5, 0], [1, 0]]);
    const delays = Array.from({ length: 8 }, (_, k) => Number(css.match(new RegExp(`\\.r${k} \\{ animation-delay: (-?[\\d.]+)s; \\}`))?.[1]));
    delays.forEach((d, k) => assert.ok(Math.abs(d - ((k + 0.5) / 8 * period - period)) < 1e-9, `r${k}: ${d}`));
    const opacity = (phase: number) => {
        const p = ((phase % 1) + 1) % 1;
        for (let i = 1; i < frames.length; i++) {
            const [t0, o0] = frames[i - 1], [t1, o1] = frames[i];
            if (p <= t1) { return o0 + (o1 - o0) * (p - t0) / (t1 - t0); }
        }
        return 0;
    };
    for (let t = 0; t < period; t += period / 960) {
        const total = delays.reduce((sum, d) => sum + opacity((t - d) / period), 0);
        assert.ok(Math.abs(total - 2) < 1e-6, `at ${t.toFixed(3)} s the lit total is ${total}`);
    }
});
