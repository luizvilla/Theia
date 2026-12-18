// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { EVENT_STYLE, burstText, dotLabel, dotStyle, shownDots, shownTitle } from './timeline.js';

const dot = (event: string, summary: string) => ({ commit: 'c', event, summary, date: '2026-11-12T20:00:00+01:00' });

test('a dot is labelled by what changed, not by its event again', () => {
    assert.equal(dotLabel(dot('design', 'design: L 47 µH')), 'L 47 µH');
    assert.equal(dotLabel(dot('milestone', 'milestone: kp tuned')), 'kp tuned');
    assert.equal(dotLabel(dot('build', 'Build c2f17421be7dfa4a ✓')), 'Build c2f17421be7dfa4a ✓');
    assert.equal(dotLabel(dot('canvas', 'canvas: ' + 'x'.repeat(40))).length, 28);
});

test('every event the setups module commits has a style', () => {
    for (const event of ['create', 'example', 'canvas', 'code', 'design', 'build', 'flash', 'run', 'simulate', 'milestone', 'save', 'restore', 'library', 'update', 'share', 'skill', 'timing']) {
        assert.ok(EVENT_STYLE[event], event);
    }
});

test('T6: a timing dot is a stopwatch, green when its check passed, red when it failed (frame T-7)', () => {
    const pass = { ...dot('timing', 'timing check: ✓ fits (worst 41.9 µs)'), verdict: 'PASS' };
    const fail = { ...dot('timing', 'timing check: ✕ RUN: worst tick 86.0 µs'), verdict: 'FAIL' };
    assert.equal(dotStyle(pass).colour, '#5cc489');
    assert.equal(dotStyle(fail).colour, '#ef6b5b');
    assert.equal(dotStyle(pass).icon, EVENT_STYLE.timing.icon);
    assert.equal(dotLabel(pass), '✓ fits (worst 41.9 µs)');
    assert.match(shownTitle({ dots: [fail], last: fail, forks: [] }, [fail]), /^Timing check ✕ · ✕ RUN: worst tick 86\.0 µs\n/);
    assert.equal(dotStyle(dot('build', 'Build')).colour, EVENT_STYLE.build.colour);
});

let n = 0;
const at = (event: string, summary: string, time: string) => ({ commit: `c${++n}`, event, summary, date: `2026-12-01T${time}+01:00` });
/** The trial's 14:26, from the fork on. */
const burst = () => [
    at('run', 'Capture', '14:25:20'), at('design', 'design: L 45.8 µH', '14:26:14'), at('design', 'design: L 64.6 µH', '14:26:14'),
    at('design', 'design: L 30.4 µH', '14:26:16'), at('design', 'design: L 11.8 µH', '14:26:16'), at('design', 'design: C 17.6 µF', '14:26:17'),
    at('design', 'design: C 26.4 µF', '14:26:18'), at('design', 'design: L 18.5 µH', '14:26:19'), at('design', 'design: L 33.1 µH', '14:26:20'),
    at('simulate', 'Capture on the simulator', '14:26:33'), at('design', 'design: L 40 µH', '14:26:40'),
];

test('#67: a burst of slider moves is one event, and says from what to what', () => {
    const dots = burst();
    const shown = shownDots(dots, { [dots[1].commit]: ['buck-voltage-mode-3'] }, dots[10].commit);
    assert.deepEqual(shown.map(s => s.dots.length), [1, 1, 7, 1, 1], 'the fork stays apart, nothing merges across a simulation');
    assert.equal(burstText(shown[2], dots), 'L 45.8 → 33.1 µH, C 17.6 → 26.4 µF');
    assert.match(shownTitle(shown[2], dots), /^design · 7 changes in 1 min\nL 45\.8 → 33\.1 µH/);
    assert.match(shownTitle(shown[1], dots), /^design · L 45\.8 µH\na branch leaves here: buck-voltage-mode-3\n/);
    assert.equal(shown[2].last, dots[8], 'a click previews the last');
});

test('#67: where the setup is now closes an event, so it stays in sight', () => {
    const dots = burst();
    assert.deepEqual(shownDots(dots, {}, dots[4].commit).map(s => s.dots.length), [1, 4, 4, 1, 1]);
});

test('#67: nothing merges across a build, an upload, a run or a simulation, over a minute, or with gains written into the code', () => {
    for (const event of ['build', 'flash', 'run', 'simulate', 'example', 'milestone', 'save']) {
        assert.equal(shownDots([at('design', 'design: L 1 µH', '10:00:00'), at(event, event, '10:00:01'), at('design', 'design: L 2 µH', '10:00:02')]).length, 3, event);
        assert.equal(shownDots([at(event, 'a', '10:00:00'), at(event, 'b', '10:00:01')]).length, 2, event);
    }
    assert.equal(shownDots([at('design', 'design: L 1 µH', '10:00:00'), at('design', 'design: L 2 µH', '10:01:01')]).length, 2);
    assert.equal(shownDots([at('design', 'design: L 1 µH', '10:00:00'), at('design', 'design: Kp 1, Ti 2 s in control.cpp', '10:00:05')]).length, 2);
    assert.equal(shownDots([at('canvas', 'canvas: a', '10:00:00'), at('design', 'design: L 2 µH', '10:00:05')]).length, 2);
});

test('K5 (Q360): a step of an AI takeover says the agent\'s reason on hover', () => {
    const dot = { commit: 'a1b2c3d4e5', event: 'build', summary: 'Build 1a2b3c4 ✓', date: '2026-12-17T01:00:00+01:00', ai: 'Kp 0.03 → 0.02: overshoot 12 %' };
    const title = shownTitle({ dots: [dot], last: dot, forks: [] }, [dot]);
    assert.match(title, /\nAI · Kp 0\.03 → 0\.02: overshoot 12 %\n/);
    const own = { ...dot, ai: null };
    assert.doesNotMatch(shownTitle({ dots: [own], last: own, forks: [] }, [own]), /AI ·/);
});
