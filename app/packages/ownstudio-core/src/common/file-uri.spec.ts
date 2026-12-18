// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { fileUri, isAbsolutePath } from './file-uri.js';

test('Windows rush: absolute paths of every system, and file URIs from paths', () => {
    for (const p of ['/home/x/setup', 'C:\\Users\\x\\OwnStudio', 'c:/Users/x', '\\\\server\\share\\x']) {
        assert.ok(isAbsolutePath(p), p);
    }
    for (const p of ['ownstudio/reports/a.html', 'reports\\a.html', 'C:relative']) {
        assert.ok(!isAbsolutePath(p), p);
    }
    assert.equal(fileUri('/home/x/setup', 'src/main.cpp').toString(), 'file:///home/x/setup/src/main.cpp');
    assert.equal(fileUri('/home/x/my setup').path.fsPath(), '/home/x/my setup');
});
