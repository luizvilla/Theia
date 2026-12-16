// SPDX-License-Identifier: LGPL-2.1-only
// K2 (#134, Q355, Q357, frame 68): what the AI tab's skill buttons and Settings › Updates' Skills line say.
import * as assert from 'assert';
import { test } from 'node:test';
import { SetupSkill, skillHover, skillLabel, skillsLine } from './skills.js';

const skill = (name: string, more: Partial<SetupSkill> = {}): SetupSkill => ({
    name, title: name, description: `What ${name} covers. Use when testing.`, path: `.agents/skills/${name}/SKILL.md`,
    source: 'board', edited: false, update: false, ...more,
});

test('K2: the board skills have short labels, others their name in words', () => {
    assert.deepStrictEqual(['owntech-sdk', 'twist', 'buck-tuning', 'ownstudio', 'grilling'].map(skillLabel),
        ['SDK calls', 'Twist', 'Buck tuning', 'OwnStudio', 'Grilling']);
    assert.strictEqual(skillLabel('my_own-skill'), 'My own skill');
});

test('K2: the hover says what it covers, whether it is edited, its licence, and where a click goes', () => {
    const hover = skillHover(skill('grilling', { edited: true, license: '.agents/skills/grilling/LICENSE' }));
    assert.match(hover, /^What grilling covers/);
    assert.match(hover, /Edited in this setup: updates never replace it/);
    assert.match(hover, /licence: \.agents\/skills\/grilling\/LICENSE/);
    assert.match(hover, /Click to open \.agents\/skills\/grilling\/SKILL\.md/);
    assert.match(skillHover(skill('x', { problem: 'no front matter' })), /cannot be read: no front matter/);
    assert.match(skillHover(skill('grill-me', { source: 'added', from: 'https://github.com/mattpocock/skills' })), /Added from https:\/\/github\.com\/mattpocock\/skills\./);
    assert.strictEqual(skillLabel('grill-me'), 'Grill me');
});

test('K2: Update only for unedited skills; an edited one is kept and named in the hover', () => {
    assert.deepStrictEqual(skillsLine(undefined), { sub: 'not read yet', hover: '', update: false });
    assert.strictEqual(skillsLine([skill('twist'), skill('grilling')]).sub, '2 skills, up to date');
    const mixed = skillsLine([skill('twist', { update: true }), skill('buck-tuning', { update: true, edited: true })]);
    assert.strictEqual(mixed.update, true);
    assert.strictEqual(mixed.sub, '1 update: Twist');
    assert.match(mixed.hover, /Buck tuning: a newer version, not applied: you edited this skill/);
    const kept = skillsLine([skill('buck-tuning', { update: true, edited: true })]);
    assert.strictEqual(kept.update, false);
    assert.strictEqual(kept.sub, 'up to date; 1 edited skill kept as you made it');
});
