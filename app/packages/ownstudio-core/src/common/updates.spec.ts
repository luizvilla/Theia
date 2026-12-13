// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkedAgo, colleagueLine, coreLine, dueForCheck, getThemSaid, hasNews, librariesLine, DAY_MS } from './updates.js';
import type { GetThemResult, UpdatesStatus } from './setup-protocol.js';

const now = Date.parse('2026-12-14T02:00:00Z');
const status = (o: Partial<UpdatesStatus>): UpdatesStatus => ({
    checked: '2026-12-14T01:50:00Z', core: { branch: 'main', head: 'f6adf68', new: 0, commits: [] }, libraries: [], problems: [],
    conflicts: null, resolving: null, side: null, news: false, seen: true, ...o,
});

test('the daily check: never checked, or a day ago', () => {
    assert.equal(dueForCheck(null, now), true);
    assert.equal(dueForCheck(new Date(now - DAY_MS + 60_000).toISOString(), now), false);
    assert.equal(dueForCheck(new Date(now - DAY_MS).toISOString(), now), true);
    assert.equal(checkedAgo('2026-12-14T01:50:00Z', now), 'checked 10 min ago');
    assert.equal(checkedAgo('2026-12-13T01:00:00Z', now), 'checked yesterday');
});

test('Core: Look for updates, then Update with the commits on hover (frame 47)', () => {
    assert.deepEqual(coreLine(status({}), now), { sub: 'up to date · checked 10 min ago', action: 'look', hover: '' });
    const line = coreLine(status({ core: { branch: 'main', head: 'f6adf68', new: 2, commits: ['f6adf68 Spin: faster ADC', 'a1b2c3d Docs'] } }), now);
    assert.equal(line.sub, '2 new commits · checked 10 min ago');
    assert.equal(line.action, 'update');
    assert.equal(line.hover, 'f6adf68 Spin: faster ADC\na1b2c3d Docs');
});

test('Core: conflicts wait with their count; Resolve…, then Finish while resolving (Q346)', () => {
    const conflicts = { head: 'f6adf68', files: ['zephyr/a', 'zephyr/b'], branch: 'core-f6adf68' };
    assert.deepEqual([coreLine(status({ conflicts }), now).sub, coreLine(status({ conflicts }), now).action], ['Conflicts in 2 files', 'resolve']);
    const resolving = { path: '/x', branch: 'core-f6adf68', files: ['zephyr/a'], head: 'f6adf68', versions: {} };
    assert.equal(coreLine(status({ conflicts, resolving }), now).action, 'finish');
    assert.match(coreLine(status({ side: { head: 'f6adf68', branch: 'core-f6adf68', files: [] } }), now).sub, /lane core-f6adf68$/);
    assert.equal(coreLine(status({ problems: ['OwnTech Core could not be reached: no answer'] }), now).sub, 'could not be reached · checked 10 min ago');
});

test('libraries: "1 update: control_library", the commit messages on hover', () => {
    assert.equal(librariesLine(status({})).sub, 'up to date');
    const line = librariesLine(status({ libraries: [{ name: 'control_library', pin: 'a', branch: 'main', head: 'b', new: 2,
        commits: ['b1 Filters: faster PI anti-windup', 'b2 Docs'] }] }));
    assert.deepEqual([line.sub, line.action], ['1 update: control_library', 'update']);
    assert.equal(line.hover, 'control_library: 2 new commits\n· Filters: faster PI anti-windup\n· Docs');
});

test('the gear\'s dot: something new unseen, or conflicts waiting (Q350)', () => {
    assert.equal(hasNews(undefined), false);
    assert.equal(hasNews(status({ seen: true })), false);
    assert.equal(hasNews(status({ seen: false, news: true })), true);
    assert.equal(hasNews(status({ conflicts: { head: 'x', files: ['a'], branch: 'core-x' } })), true);
});

test('L5, frame 48: a colleague\'s line, Get them when new dots wait, Try again when they cannot be reached', () => {
    const c = { login: 'jean', branch: 'buck-voltage-mode', remote: 'jean', name: 'twist-boost', what: 'Boost at 48 V, PI retuned',
        date: '2026-12-13T01:00:00Z', new: 3, unreachable: false };
    assert.deepEqual(colleagueLine(c, now), { name: 'jean · twist-boost', sub: '3 new dots · yesterday · “Boost at 48 V, PI retuned”', action: 'get' });
    assert.deepEqual(colleagueLine({ ...c, new: 0 }, now, { count: 3, at: now - 60_000 }),
        { name: 'jean · twist-boost', sub: 'up to date · got 3 dots just now', action: 'look' });
    assert.equal(colleagueLine({ ...c, new: 0 }, now).sub, 'up to date');
    assert.deepEqual(colleagueLine({ ...c, unreachable: true, new: 0 }, now),
        { name: 'jean · twist-boost', sub: 'cannot be reached: deleted, made private, or no network', action: 'retry', tone: 'warn' });
});

test('L5, frames 50–54: what Get them says, case by case', () => {
    const r = (o: Partial<GetThemResult>): GetThemResult => ({ case: 2, login: 'jean', got: 3, last: { commit: 'c', summary: 'milestone: 48 V', event: 'milestone' },
        lane: 'by-jean/b', before: null, kept: null, moved: false, back: null, ...o });
    assert.deepEqual(getThemSaid(r({ case: 1, moved: true, back: 'a', lane: null })),
        { text: "You are now on jean's last dot, milestone: 48 V. Your files are jean's.", actions: ['Back to where I was'] });
    assert.deepEqual(getThemSaid(r({})).actions, ["Show jean's last"]);
    assert.equal(getThemSaid(r({})).text, "jean's 3 dots are on their own lane, below yours. You stay where you are.");
    assert.equal(getThemSaid(r({ case: 3, got: 2 })).text, "2 more dots on jean's lane.");
    assert.match(getThemSaid(r({ case: 4, kept: 'k' })).text, /^Your unsaved changes were kept first, as a dot/);
    assert.deepEqual(getThemSaid(r({ case: 5, from: { commit: 'b', summary: 'build', date: '' } })),
        { text: "jean started again from build. Their new dots are on their lane; the ones you had before are greyed.", actions: ['Hide the old ones'] });
});
