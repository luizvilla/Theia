// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { doxygenMarkdown } from './doxygen.js';

test('#62: a completion shows the sections of the hover, not the comment as written', () => {
    // What clangd 23 sends for TaskAPI::suspendBackgroundMs.
    const sent = '@brief This function allows to suspend a background task\n        for a specified duration expressed in milliseconds.  \n        when there is no need\n\n        DO NOT use this function in a critical task!';
    const md = doxygenMarkdown(sent);
    assert.doesNotMatch(md, /@brief/);
    assert.match(md, /^### Brief\n\nThis function allows[^]*### Details\n\nDO NOT use this function in a critical task!$/);
});

test('#62: parameters, returned values and warnings have their own sections; other text stays as it is', () => {
    const md = doxygenMarkdown('@brief Starts the PWM.\n@param[in] leg  which leg,\n   LEG1 or LEG2\n@param duty the duty\n@return 0 when it started\n@warning power!');
    assert.match(md, /### Parameters\n\n- `leg` - which leg, LEG1 or LEG2\n- `duty` - the duty\n/);
    assert.match(md, /### Returns\n\n0 when it started/);
    assert.match(md, /### Warning\n\npower!$/);
    assert.equal(doxygenMarkdown('Plain text, me@brief.org.'), 'Plain text, me@brief.org.');
});
