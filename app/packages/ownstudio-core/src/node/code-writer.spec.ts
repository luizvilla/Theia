// SPDX-License-Identifier: LGPL-2.1-only
// W12 (ADR 0037, Q310): a serial command added from the Lab is a stub case and a menu line; it is OwnStudio's to
// remove while untouched. Checked on every OwnTech example that takes characters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { readCode } from './code-reader.js';
import { addCommand, removeCommand } from './code-writer.js';

const EXAMPLES = process.env.OWNSTUDIO_EXAMPLES || path.join(os.homedir(), 'code', 'examples');
const mains = (): string[] => fs.existsSync(EXAMPLES)
    ? execFileSync('find', [EXAMPLES, '-name', 'main.cpp', '-not', '-path', '*/.pio/*']).toString().trim().split('\n').sort() : [];

test('add, read back, remove: on every example with commands', { skip: !mains().length }, async () => {
    let tried = 0;
    for (const f of mains()) {
        const text = fs.readFileSync(f, 'utf8');
        const read = await readCode(text);
        if (!read.reads || !read.reading.serial.commands.length) {
            continue;
        }
        tried++;
        const free = [...'xXyYzZwW'].find(c => !read.reading.serial.commands.some(k => k.char === c))!;
        const added = await addCommand(text, free, 'my "own" command');
        assert.ok(added.ok, `${f}: ${!added.ok && added.reason}`);
        if (!added.ok) {
            continue;
        }
        const after = await readCode(added.text);
        const command = after.reads ? after.reading.serial.commands.find(c => c.char === free) : undefined;
        assert.ok(command?.stub, `${f}: the new case reads back as a stub`);
        assert.equal(command?.line, added.line, `${f}: at the line given`);
        const hadMenu = read.reading.serial.commands.some(c => c.text);
        if (hadMenu) {
            assert.equal(command?.text, 'my \'own\' command', `${f}: its menu line`);
        }
        assert.ok(after.reads && read.reading.serial.commands.every(c => after.reading.serial.commands.some(k => k.char === c.char && !k.stub)),
            `${f}: the example's own commands stay, none of them a stub`);
        const removed = await removeCommand(added.text, free);
        assert.ok(removed.ok, `${f}: removed while a stub`);
        assert.equal(removed.ok && removed.text, text, `${f}: main.cpp as it was`);
        const edited = added.text.replace(`/* OwnStudio: write what '${free}' does here */`, `/* OwnStudio: write what '${free}' does here */\n        duty_cycle = 0.5;`);
        const refused = await removeCommand(edited, free);
        assert.equal(refused.ok, false, `${f}: an edited case is the person's`);
        assert.match(!refused.ok ? refused.reason : '', /has code of its own now/);
    }
    assert.ok(tried >= 27, `examples tried: ${tried}`);
});

test('refusals: a command that exists, a bad character, code without a switch, code that does not read', async () => {
    const code = 'void comm(char c)\n{\n    switch (c) {\n    case \'p\':\n        go();\n        break;\n    default:\n        break;\n    }\n}\n';
    assert.match((await addCommand(code, 'p', 'again') as { reason: string }).reason, /already a command/);
    assert.match((await addCommand(code, ' ', 'space') as { reason: string }).reason, /one printable character/);
    assert.match((await addCommand('int main() { return 0; }\n', 'x', 'x') as { reason: string }).reason, /no switch/);
    assert.match((await addCommand(code.replace('go();', 'go('), 'x', 'x') as { reason: string }).reason, /error at line/);
    const added = await addCommand(code, 'x', 'mine');
    assert.ok(added.ok);
    assert.ok(added.ok && added.text.indexOf('case \'x\'') < added.text.indexOf('default:'), 'before default:');
    assert.equal(added.ok && added.line, 7);
});
