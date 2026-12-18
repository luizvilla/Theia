// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { feedbackFolderName, feedbackMarkdown } from './feedback.js';

test('Windows rush: a feedback note reads as Markdown, its folder name has no colon', () => {
    const when = new Date('2026-12-21T14:05:09.123Z');
    assert.equal(feedbackFolderName(when), '2026-12-21T14-05-09');
    const text = feedbackMarkdown({
        doing: 'simulating the buck', happened: 'the curves never came\nthe spinner kept turning', weight: 'blocked',
        screenshot: 'data:image/png;base64,AAAA', from: 'person', context: { setup: 'C:\\Users\\x\\OwnStudio\\setups\\a', tabs: ['Lab'] },
    }, when);
    assert.match(text, /^# Blocked me: the curves never came\n/);
    assert.match(text, /from the person/);
    assert.match(text, /## What happened\n\nthe curves never came\nthe spinner kept turning\n/);
    assert.match(text, /!\[screenshot\]\(screenshot\.png\)/);
    assert.match(text, /- setup: C:\\Users\\x\\OwnStudio\\setups\\a\n- tabs: \["Lab"\]\n$/);
    assert.doesNotMatch(feedbackMarkdown({ doing: 'x', happened: '', weight: 'idea', from: 'agent', context: {} }, when), /screenshot/);
});
