// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W4 round 4 (#90, decision log note on Q289): "Back to blocks". A procedure made with
// "Edit as Python" opens as blocks again when every line of it is a block call, as the blocks
// write them; otherwise the first other line is named, with its number, and the file stays Python.
// There are no custom-step blocks: a line that is not a block keeps the file in Python.
import { liveLabel, liveUnit } from './live-bar.js';
import { SequenceNode } from './sequence.js';
import { Fields, SequenceBoard, block, sequencePython } from './sequence-steps.js';

export type FromPython = { sequence: SequenceNode; title: string } | { line: number; sentence: string };

class Refused extends Error {
    constructor(readonly line: number, readonly sentence: string) {
        super(sentence);
    }
}

interface Line { no: number; depth: number; code: string }

/** A value of a call: a string, a number, a name (a loop's variable, True, False) or name=value. */
type Arg = { str: string } | { num: number } | { name: string } | { key: string; value: Arg };

const BLOCK_CALLS = 'seq.set, seq.wait, seq.instrument, seq.monitor, seq.ask, seq.check, with seq.power(), with seq.capture(), for';

/** "12 V" from 12 and V; "80 ms" from 0.08 and s: the text a person types in the chip. */
export function quantityText(n: number, unit: string): string {
    const num = (x: number) => String(Number(x.toPrecision(12)));
    if (!unit || n === 0 || Math.abs(n) >= 1) {
        return unit ? `${num(n)} ${unit}` : num(n);
    }
    return Math.abs(n) >= 1e-3 ? `${num(n * 1e3)} m${unit}` : `${num(n * 1e6)} µ${unit}`;
}

/** The code of a line without a comment after it (a # inside a string stays). */
function code(text: string): string {
    let quote = '';
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quote) {
            if (c === '\\') {
                i++;
            } else if (c === quote) {
                quote = '';
            }
        } else if (c === '"' || c === "'") {
            quote = c;
        } else if (c === '#') {
            return text.slice(0, i).trimEnd();
        }
    }
    return text.trimEnd();
}

/** The arguments between a call's brackets, or undefined when they are not plain values. */
function args(text: string): Arg[] | undefined {
    const out: Arg[] = [];
    let rest = text.trim();
    const value = (): Arg | undefined => {
        let m = /^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/.exec(rest);
        if (m) {
            rest = rest.slice(m[0].length).trim();
            const body = m[0].slice(1, -1);
            try {
                return { str: JSON.parse(`"${m[0][0] === "'" ? body.replace(/\\'/g, "'").replace(/"/g, '\\"') : body}"`) };
            } catch {
                return undefined;
            }
        }
        m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(rest);
        if (m) {
            rest = rest.slice(m[0].length).trim();
            return { num: Number(m[0]) };
        }
        m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
        if (m) {
            rest = rest.slice(m[0].length).trim();
            if (rest.startsWith('=')) {
                rest = rest.slice(1).trim();
                const v = value();
                return v && { key: m[0], value: v };
            }
            return { name: m[0] };
        }
        return undefined;
    };
    while (rest) {
        const v = value();
        if (!v) {
            return undefined;
        }
        out.push(v);
        if (rest.startsWith(',')) {
            rest = rest.slice(1).trim();
        } else if (rest) {
            return undefined;
        }
    }
    return out;
}

/**
 * The sequence a procedure's Python draws, when every line is one the blocks write (header,
 * `seq.…` calls, `with`, `for` and `pass`); blank lines and comments are allowed and not kept.
 */
export function pythonSequence(text: string, board: SequenceBoard): FromPython {
    try {
        return read(text, board);
    } catch (e) {
        if (e instanceof Refused) {
            return { line: e.line, sentence: e.sentence };
        }
        throw e;
    }
}

function read(text: string, board: SequenceBoard): { sequence: SequenceNode; title: string } {
    const raw = text.split('\n');
    const lines: Line[] = [];
    raw.forEach((t, i) => {
        const c = code(t);
        if (!c.trim()) {
            return;
        }
        const indent = /^ */.exec(c)![0].length;
        if (c[indent] === '\t' || indent % 4) {
            throw new Refused(i + 1, `Line ${i + 1} is not indented by four spaces as the blocks write it.`);
        }
        lines.push({ no: i + 1, depth: indent / 4, code: c.trim() });
    });
    const notOne = (line: Line) => new Refused(line.no,
        `Line ${line.no} is not a line the blocks write: ${line.code}`);
    const notBlock = (line: Line) => new Refused(line.no,
        `Line ${line.no} is not a block: ${line.code}. Only block calls (${BLOCK_CALLS}) go back to blocks.`);

    // the header: the lines the blocks write before run(), the title the only thing to change
    const start = lines.findIndex(l => l.depth === 0 && l.code === 'def run(target, ctx):');
    const titleLine = lines.find(l => l.depth === 1 && l.code.startsWith('"title":'));
    const titleArg = titleLine && args(titleLine.code.slice('"title":'.length).replace(/,$/, ''));
    const title = titleArg?.length === 1 && 'str' in titleArg[0] ? titleArg[0].str : undefined;
    if (start < 0 || title === undefined) {
        const line = lines.find(l => !l.code.startsWith('from ') && !l.code.startsWith('PROCEDURE') && !l.code.startsWith('"')
            && l.code !== '}') ?? lines[0];
        throw line ? notOne(line) : new Refused(1, 'Line 1: the file is empty; the blocks write a PROCEDURE and a run().');
    }
    const expected = sequencePython(block('seq', { record: '' }, []), board, '', title).split('\n')
        .filter(l => l.trim() && !l.startsWith('#'));
    const header = expected.slice(0, expected.indexOf('def run(target, ctx):') + 2);    // with the seq = Sequence(...) line
    const got = lines.slice(0, start + 2);
    for (let i = 0; i < header.length; i++) {
        const line = got[i] ?? lines[lines.length - 1];
        if (!got[i] || '    '.repeat(line.depth) + line.code !== header[i]) {
            throw notOne(line);
        }
    }
    const body = lines.slice(start + 2);
    const first = body[0];
    const last = body[body.length - 1];
    if (!first || first.depth !== 1 || first.code !== 'seq.setup_check()') {
        throw new Refused(first?.no ?? got[got.length - 1].no,
            `Line ${first?.no ?? got[got.length - 1].no}: the blocks start run() with seq.setup_check().`);
    }
    const report = last.depth === 1 && /^seq\.report\((.*)\)$/.exec(last.code);
    const record = report && args(report[1]);
    if (last === first || !record || record.length !== 1 || !('str' in record[0])) {
        throw new Refused(last.no, `Line ${last.no}: the blocks end run() with seq.report("<record>").`);
    }

    const kids = steps(body.slice(1, -1), 0, 1, board, notBlock).nodes;
    const sequence = block('seq', { record: record[0].str, title }, kids);
    return { sequence, title };
}

/** The blocks of the lines from `i` at `depth`, until a line less indented. */
function steps(lines: Line[], i: number, depth: number, board: SequenceBoard, notBlock: (l: Line) => Refused):
    { nodes: SequenceNode[]; next: number } {
    const nodes: SequenceNode[] = [];
    const inner = (line: Line): SequenceNode[] => {
        const r = steps(lines, i + 1, depth + 1, board, notBlock);
        if (r.next === i + 1) {
            throw new Refused(line.no, `Line ${line.no} opens a block with nothing in it: write pass inside.`);
        }
        i = r.next;
        return r.nodes;
    };
    while (i < lines.length && lines[i].depth >= depth) {
        const line = lines[i];
        if (line.depth > depth) {
            throw new Refused(line.no, `Line ${line.no} is indented more than the block above it holds.`);
        }
        const c = line.code;
        let m: RegExpExecArray | null;
        if (c === 'pass') {
            i++;
        } else if (c === 'with seq.power():') {
            nodes.push(block('power', {}, inner(line)));
        } else if ((m = /^with seq\.capture\((.*)\):$/.exec(c))) {
            const signals = strings(m[1], line, notBlock);
            const held = inner(line);
            if (held.length > 1) {
                throw new Refused(line.no, `Line ${line.no}: a capture holds one step, the one it captures around; it holds ${held.length}.`);
            }
            nodes.push(block('cap', { signals: signals.join(' ') }), ...held);
        } else if ((m = /^for _ in range\((\d+)\):$/.exec(c))) {
            nodes.push(block('loop', { count: m[1] }, inner(line)));
        } else if ((m = /^for ([A-Za-z_][A-Za-z0-9_]*) in \[(.*)\]:$/.exec(c))) {
            const values = args(m[2]);
            if (!values?.length || !values.every(v => 'num' in v)) {
                throw notBlock(line);
            }
            const kids = inner(line);
            const unit = varUnit(m[1], kids, board);
            nodes.push(block('loop', { var: m[1], values: values.map(v => quantityText((v as { num: number }).num, unit)).join(', ') }, kids));
        } else if ((m = /^seq\.([a-z_]+)\((.*)\)$/.exec(c))) {
            nodes.push(call(m[1], args(m[2]), line, board, notBlock));
            i++;
        } else {
            throw notBlock(line);
        }
    }
    return { nodes, next: i };
}

function strings(text: string, line: Line, notBlock: (l: Line) => Refused): string[] {
    const a = args(text);
    if (!a?.length || !a.every(v => 'str' in v)) {
        throw notBlock(line);
    }
    return a.map(v => (v as { str: string }).str);
}

/** One `seq.…(…)` line as its block. */
function call(name: string, a: Arg[] | undefined, line: Line, board: SequenceBoard, notBlock: (l: Line) => Refused): SequenceNode {
    const str = (v: Arg | undefined) => v && 'str' in v ? v.str : undefined;
    const value = (v: Arg | undefined, unit: string): string | undefined =>
        !v ? undefined : 'num' in v ? quantityText(v.num, unit) : 'name' in v ? v.name : undefined;
    const fields = ((): Fields | undefined => {
        if (!a) {
            return undefined;
        }
        switch (name) {
            case 'set': {
                const setting = str(a[0]);
                const v = value(a[1], board.settings[setting ?? '']?.unit ?? '');
                return a.length === 2 && setting !== undefined && v !== undefined ? { name: setting, value: v } : undefined;
            }
            case 'wait':
                return a.length === 1 && 'num' in a[0] ? { time: quantityText(a[0].num, 's') } : undefined;
            case 'instrument': {
                const [instrument, setting] = [str(a[0]), str(a[1])];
                const v = value(a[2], board.instruments[instrument ?? '']?.settings[setting ?? ''] ?? '');
                return a.length === 3 && instrument !== undefined && setting !== undefined && v !== undefined
                    ? { instrument, setting, value: v } : undefined;
            }
            case 'monitor':
                return a.length && a.every(v => 'str' in v) ? { signals: a.map(v => (v as { str: string }).str).join(' ') } : undefined;
            case 'ask':
                return a.length === 1 && str(a[0]) !== undefined ? { question: str(a[0])! } : undefined;
            case 'check': {
                const signal = str(a[0]);
                const unit = liveUnit(board.values.find(p => liveLabel(p) === signal) ?? '') ?? '';
                const relative = a[3] && 'key' in a[3] && a[3].key === 'relative' && 'name' in a[3].value ? a[3].value.name : undefined;
                if (signal === undefined || !(a.length === 4 && (relative === 'True' || relative === 'False'))
                    || !('num' in a[1]) || !('num' in a[2])) {
                    return undefined;
                }
                const tol = relative === 'True' ? `${String(Number(a[2].num.toPrecision(12)))} %` : quantityText(a[2].num, unit);
                return { signal, value: quantityText(a[1].num, unit), tolerance: tol };
            }
            case 'setup_check':
                throw new Refused(line.no, `Line ${line.no}: seq.setup_check() comes once, first in run().`);
            case 'report':
                throw new Refused(line.no, `Line ${line.no}: seq.report() comes once, last in run().`);
            default:
                return undefined;
        }
    })();
    if (!fields) {
        throw notBlock(line);
    }
    const kind = { set: 'set', wait: 'wait', instrument: 'instr', monitor: 'mon', ask: 'ask', check: 'check' }[name] as SequenceNode['kind'];
    return block(kind, fields);
}

/** A loop variable's unit: that of the first setting it is given to inside the loop. */
function varUnit(name: string, kids: SequenceNode[], board: SequenceBoard): string {
    for (const node of kids) {
        const f = node.fields ?? {};
        if (node.kind === 'set' && f.value === name) {
            return board.settings[f.name ?? '']?.unit ?? '';
        }
        if (node.kind === 'instr' && f.value === name) {
            return board.instruments[f.instrument ?? '']?.settings[f.setting ?? ''] ?? '';
        }
        const inner = node.kids && varUnit(name, node.kids, board);
        if (inner) {
            return inner;
        }
    }
    return '';
}
