// SPDX-License-Identifier: LGPL-2.1-only
// W11 (ADR 0037): the code reading. Its serial part is checked against W3's serial_link.py on every OwnTech
// example (both must name the same columns and commands); the scope against two examples read by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCode } from './code-reader.js';
import { readSetup } from './setup-reader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLES = process.env.OWNSTUDIO_EXAMPLES || path.join(os.homedir(), 'code', 'examples');
const PYTHON = process.env.OWNSTUDIO_PYTHON || '/data/ownstudio/build/venv-mission/bin/python';
const LAB = path.resolve(__dirname, '../../../../python');
const mains = (): string[] => fs.existsSync(EXAMPLES)
    ? execFileSync('find', [EXAMPLES, '-name', 'main.cpp', '-not', '-path', '*/.pio/*']).toString().trim().split('\n').sort() : [];

test('the serial columns and commands match serial_link.py on every example', { skip: !fs.existsSync(PYTHON) || !mains().length }, async () => {
    const files = mains();
    const script = 'import json,sys,pathlib\nfrom ownstudio_lab.serial_link import layouts, commands\n'
        + 'print(json.dumps({f: {"layouts": layouts(pathlib.Path(f).read_text(errors="replace")), "commands": commands(pathlib.Path(f).read_text(errors="replace"))} for f in sys.argv[1:]}))';
    const python = JSON.parse(execFileSync(PYTHON, ['-c', script, ...files], { env: { ...process.env, PYTHONPATH: LAB } }).toString());
    let withCommands = 0;
    for (const f of files) {
        const read = await readCode(fs.readFileSync(f, 'utf8'));
        assert.ok(read.reads, `${f} reads`);
        if (!read.reads) {
            continue;
        }
        assert.deepEqual(read.reading.serial.layouts, python[f].layouts, `${f}: columns`);
        assert.deepEqual(read.reading.serial.commands.map(c => ({ char: c.char, text: c.text })), python[f].commands, `${f}: commands`);
        withCommands += read.reading.serial.commands.length ? 1 : 0;
    }
    assert.ok(withCommands >= 27, `examples with commands: ${withCommands}`);
});

test('the board settings are V5\'s on every example', { skip: !mains().length }, async () => {
    for (const f of mains()) {
        const text = fs.readFileSync(f, 'utf8');
        const read = await readCode(text);
        assert.ok(read.reads);
        assert.deepEqual(read.reads && read.reading.setup, await readSetup(text), f);
    }
});

test('the scope of scope_simple_example and of an Ownverter example', { skip: !mains().length }, async () => {
    const simple = await readCode(fs.readFileSync(path.join(EXAMPLES, 'TWIST/DC_DC/scope_simple_example/main.cpp'), 'utf8'));
    assert.ok(simple.reads);
    const s = simple.reads ? simple.reading.scope : undefined;
    assert.ok(s);
    assert.equal(s.name, 'scope');
    assert.equal(s.size, 2048);
    assert.equal(s.sizeText, 'NB_DATAS');
    assert.deepEqual(s.channels.map(c => c.name), ['I1_low', 'V1_low', 'I2_low', 'V2_low', 'duty_cycle', 'V_high']);
    assert.equal(s.delay, 0.2);
    assert.deepEqual(s.trigger, { name: 'a_trigger', line: 112 });
    assert.deepEqual(s.dumpFunctions, ['dump_scope_datas']);
    assert.deepEqual(s.retrieve, ['r']);
    const manual = await readCode(fs.readFileSync(path.join(EXAMPLES, 'OWNVERTER/basic/power_open_loop_manual_duty/main.cpp'), 'utf8'));
    const m = manual.reads ? manual.reading.scope : undefined;
    assert.ok(m);
    assert.deepEqual(m.channels.map(c => c.name), ['duty_cycle', 'mode']);
    assert.deepEqual(m.retrieve, ['r']);
    assert.deepEqual(m.restart, ['q']);
    assert.equal(m.trigger?.name, 'mytrigger');
});

test('code that does not read gives the line where it stops', async () => {
    const text = 'void setup_routine()\n{\n    shield.power.initBuck(ALL);\n    shield.power.setPhaseShift(LEG2, \n}\n\nint main() { return 0; }\n';
    const read = await readCode(text);
    assert.equal(read.reads, false);
    assert.equal(!read.reads && read.file, 'main.cpp');
    assert.equal(!read.reads && read.line, 4, 'the line of the open call');
    const fine = await readCode(text.replace('setPhaseShift(LEG2, ', 'setPhaseShift(LEG2, 90);'));
    assert.ok(fine.reads);
});

test('data objects by name, and a data_objects.yaml that does not read', async () => {
    const yaml = 'groups:\n  - name: Measurements\n    objects:\n      - {name: rV_LOW1, id: 1, type: f32}\n      - {name: rI_LOW1, id: 2, type: f32}\n';
    const read = await readCode('int main() { return 0; }\n', yaml);
    assert.deepEqual(read.reads && read.reading.dataObjects, ['Measurements/rV_LOW1', 'Measurements/rI_LOW1']);
    assert.deepEqual(read.reads && read.reading.from, ['main.cpp', 'data_objects.yaml']);
    const broken = await readCode('int main() { return 0; }\n', 'groups:\n  - name: [unclosed\n');
    assert.equal(broken.reads, false);
    assert.equal(!broken.reads && broken.file, 'data_objects.yaml');
});
