// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { outputPlaces } from './output-links.js';

test('#62: a compiler message names a file, a line and a column', () => {
    assert.deepEqual(outputPlaces("src/main.cpp:161:13: error: 'foo' was not declared in this scope").map(p => [p.path, p.line, p.column]), [['src/main.cpp', 161, 13]]);
    assert.deepEqual(outputPlaces('In file included from /s/src/a.h:3,').map(p => [p.path, p.line, p.column]), [['/s/src/a.h', 3, 1]]);
    assert.deepEqual(outputPlaces('/s/src/app.overlay:12.4-15: error').map(p => [p.path, p.line]), [['/s/src/app.overlay', 12]]);
    assert.deepEqual(outputPlaces('Compiling .pio/build/USB/src/main.o at 12:30:15'), []);
});
