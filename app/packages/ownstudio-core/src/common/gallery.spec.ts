// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byline, cardsOf, peopleLine, sharedAgo, thumbLayout } from './gallery.js';
import type { GalleryCard } from './setup-protocol.js';

const now = Date.parse('2026-12-14T02:00:00Z');
const card = (o: Partial<GalleryCard>): GalleryCard => ({
    owner: 'jean', repo: 'Core', branch: 'twist-boost', name: 'twist-boost', board: 'twist', what: 'Boost at 48 V, PI retuned',
    canvas: { nodes: [{ id: 'board', part: 'twist' }], wires: [] }, date: '2026-12-12T01:00:00Z', private: false, invitation: null, ...o,
});

test('frame 46: a card says who, which board and when', () => {
    assert.equal(byline(card({}), now), 'jean · Twist · 2 days');
    assert.equal(byline(card({ owner: 'owntech-foundation' }), now), 'OwnTech · Twist · example');
    assert.equal(byline(card({ invitation: 'x', board: '' }), now), 'jean invites you · private');
    assert.equal(sharedAgo('2026-12-14T00:00:00Z', now), 'today');
    assert.equal(sharedAgo('2026-12-13T01:00:00Z', now), 'yesterday');
    assert.equal(sharedAgo('2026-12-05T01:00:00Z', now), 'last week');
    assert.equal(sharedAgo('2026-10-01T01:00:00Z', now), '2 months');
    assert.equal(sharedAgo('', now), '');
});

test('the chips filter by person; People says how many each shared', () => {
    const cards = [card({}), card({ owner: 'mariana' }), card({ owner: 'Jean', private: true })];
    assert.equal(cardsOf(cards, undefined).length, 3);
    assert.deepEqual(cardsOf(cards, 'jean').map(c => c.owner), ['jean', 'Jean']);
    assert.equal(peopleLine({ login: 'owntech-foundation', fixed: true }), 'the examples');
    assert.equal(peopleLine({ login: 'jean', fixed: false, shared: 2 }), '2 shared setups');
    assert.equal(peopleLine({ login: 'jean', fixed: false, shared: 1 }), '1 shared setup');
    assert.equal(peopleLine({ login: 'jean', fixed: false, shared: 0 }), 'nothing shared yet');
    assert.equal(peopleLine({ login: 'jean', fixed: false }), '');
});

test("Q339: the card's picture is laid out from its canvas, the board bigger, wires between parts", () => {
    const one = thumbLayout({ nodes: [{ id: 'board', part: 'twist' }] }, 'twist');
    assert.equal(one.boxes.length, 1);
    assert.equal(one.boxes[0].board, true);
    assert.equal(one.boxes[0].x, (184 - 64) / 2);
    const two = thumbLayout({ nodes: [{ id: 'board', part: 'twist', x: 300, y: 100 } as never, { id: 'load', part: 'resistor', x: 600, y: 200 } as never],
        wires: [{ from: { node: 'board', port: 'out' }, to: { node: 'load', port: 'a' } }] }, 'twist');
    assert.deepEqual(two.boxes.map(b => [b.x, b.y, b.board]), [[8, 8, true], [112, 50, false]]);
    assert.equal(two.lines.length, 1);
    assert.deepEqual(thumbLayout(null, 'twist'), { boxes: [], lines: [] });
});
