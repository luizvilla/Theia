// SPDX-License-Identifier: LGPL-2.1-only
// T9 (#98, ADR 0036): the Blocks view's reading of the critical task. A pilot, read-only: the C++ stays the source of truth.
// Power API calls are named blocks, an if/switch/loop is a C-shaped block, an OWN_TIMING section holds its blocks, and any
// other statement is a grey "C++" block with its text. The view never refuses a file: what it does not know is grey.
import { TimingRecord, TimingSegment } from './timing-protocol.js';

export type BlockKind = 'api' | 'branch' | 'section' | 'cpp';

export interface CodeBlock {
    kind: BlockKind;
    label: string;
    /** The C++ it draws, whitespace collapsed. */
    text: string;
    /** 1-based lines in the file, inclusive. */
    from: number;
    to: number;
    /** A C-shaped block's arms (if / else if / else, the cases of a switch, a loop's body). */
    branches?: Array<{ label: string; blocks: CodeBlock[] }>;
    /** A section's blocks, and its name. */
    blocks?: CodeBlock[];
    section?: string;
}

export interface CriticalTask {
    /** The function's first and last lines. */
    from: number;
    to: number;
    blocks: CodeBlock[];
}

const FUNCTION = /\bvoid\s+loop_critical_task\s*\(\s*(?:void)?\s*\)\s*\{/g;

/** The critical task of a C++ file, as blocks; undefined when the file has no loop_critical_task() body. */
export function readCriticalTask(source: string): CriticalTask | undefined {
    let match: RegExpExecArray | null;
    let start = -1;
    FUNCTION.lastIndex = 0;
    while ((match = FUNCTION.exec(source))) {
        start = match.index + match[0].length;          // the last definition (declarations have no body)
    }
    if (start < 0) {
        return undefined;
    }
    const lineAt = lineIndex(source);
    const reader = new Reader(source, start, lineAt);
    const blocks = reader.list();
    const end = reader.at;                               // at the function's closing brace
    return { from: lineAt(source.lastIndexOf('loop_critical_task', start)), to: lineAt(end), blocks: mergeReads(blocks) };
}

function lineIndex(source: string): (offset: number) => number {
    const starts = [0];
    for (let i = 0; i < source.length; i++) {
        if (source[i] === '\n') { starts.push(i + 1); }
    }
    return offset => {
        let lo = 0, hi = starts.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= offset) { lo = mid; } else { hi = mid - 1; }
        }
        return lo + 1;
    };
}

const squash = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ').replace(/\s+/g, ' ').trim();

class Reader {
    constructor(readonly src: string, public at: number, readonly lineAt: (offset: number) => number) { }

    /** Skips blanks and comments; returns where the first comment began, if one did (a comment belongs to what follows). */
    skip(): number | undefined {
        let comment: number | undefined;
        for (;;) {
            while (this.at < this.src.length && /\s/.test(this.src[this.at])) { this.at++; }
            if (this.src.startsWith('//', this.at)) {
                comment ??= this.at;
                const nl = this.src.indexOf('\n', this.at);
                this.at = nl < 0 ? this.src.length : nl + 1;
            } else if (this.src.startsWith('/*', this.at)) {
                comment ??= this.at;
                const close = this.src.indexOf('*/', this.at + 2);
                this.at = close < 0 ? this.src.length : close + 2;
            } else {
                return comment;
            }
        }
    }

    word(): string {
        return /^[A-Za-z_]\w*/.exec(this.src.slice(this.at, this.at + 64))?.[0] ?? '';
    }

    /** From an opening ( [ { to its match; returns the text inside. Strings and comments are stepped over. */
    balanced(): string {
        const open = this.src[this.at], close = ({ '(': ')', '[': ']', '{': '}' } as Record<string, string>)[open];
        const begin = this.at + 1;
        let depth = 0;
        for (; this.at < this.src.length; this.at++) {
            const c = this.src[this.at];
            if (c === '"' || c === '\'') { this.string(c); continue; }
            if (this.src.startsWith('//', this.at)) { this.at = this.src.indexOf('\n', this.at); if (this.at < 0) { this.at = this.src.length; } continue; }
            if (this.src.startsWith('/*', this.at)) { this.at = this.src.indexOf('*/', this.at) + 1; continue; }
            if (c === open) { depth++; }
            if (c === close && --depth === 0) { this.at++; return this.src.slice(begin, this.at - 1); }
        }
        return this.src.slice(begin);
    }

    string(quote: string): void {
        for (this.at++; this.at < this.src.length && this.src[this.at] !== quote; this.at++) {
            if (this.src[this.at] === '\\') { this.at++; }
        }
    }

    /** Statements until the closing brace of the list (left on it) or the end. */
    list(): CodeBlock[] {
        const out: CodeBlock[] = [];
        for (;;) {
            const comment = this.skip();
            if (this.at >= this.src.length || this.src[this.at] === '}') {
                return out;
            }
            const block = this.statement();
            if (comment !== undefined) {
                block.from = Math.min(block.from, this.lineAt(comment));
            }
            out.push(...(block.kind === 'cpp' && block.blocks ? block.blocks : [block]));
        }
    }

    /** One statement or a C-shaped construct. */
    statement(): CodeBlock {
        const begin = this.at;
        const word = this.word();
        if (this.src[this.at] === '{') {
            return this.compound(begin);
        }
        if (word === 'if') {
            return this.ifChain(begin);
        }
        if (word === 'switch') {
            return this.switchBlock(begin);
        }
        if (word === 'for' || word === 'while') {
            this.at += word.length;
            this.skip();
            const head = this.src[this.at] === '(' ? this.balanced() : '';
            this.skip();
            const body = this.body();
            return { kind: 'branch', label: `${word} (${squash(head)})`, text: squash(this.src.slice(begin, this.at)),
                from: this.lineAt(begin), to: this.lineAt(this.at - 1), branches: [{ label: `${word} (${squash(head)})`, blocks: body }] };
        }
        return this.simple(begin);
    }

    /** `{ … }`: an OWN_TIMING section when it starts with one, else its statements as they are. */
    compound(begin: number): CodeBlock {
        this.at++;
        const inner = this.list();
        this.at++;                                       // the closing brace
        const from = this.lineAt(begin), to = this.lineAt(this.at - 1);
        const first = inner[0];
        const name = first?.kind === 'cpp' ? /^OWN_TIMING\s*\(\s*"([^"]*)"\s*\)\s*;?$/.exec(first.text)?.[1] : undefined;
        if (name !== undefined) {
            return { kind: 'section', label: name, section: name, text: squash(this.src.slice(begin, this.at)), from, to, blocks: mergeReads(inner.slice(1)) };
        }
        // A plain block: its statements, the braces' lines given to the first and the last.
        if (inner.length) {
            inner[0].from = Math.min(inner[0].from, from);
            inner[inner.length - 1].to = Math.max(inner[inner.length - 1].to, to);
        }
        return { kind: 'cpp', label: 'C++', text: '', from, to, blocks: inner };
    }

    /** A statement's body: a compound's statements, or the one statement. */
    body(): CodeBlock[] {
        this.skip();
        if (this.src[this.at] === '{') {
            this.at++;
            const inner = mergeReads(this.list());
            this.at++;
            return inner;
        }
        return mergeReads([this.statement()]);
    }

    ifChain(begin: number): CodeBlock {
        const branches: Array<{ label: string; blocks: CodeBlock[] }> = [];
        let label = 'if';
        for (;;) {
            this.at += 2;                                // "if"
            this.skip();
            const cond = this.balanced();
            branches.push({ label: `${label} (${squash(cond)})`, blocks: this.body() });
            const save = this.at;
            this.skip();
            if (this.word() !== 'else') {
                this.at = save;
                break;
            }
            this.at += 4;
            this.skip();
            if (this.word() === 'if') {
                label = 'else if';
                continue;
            }
            branches.push({ label: 'else', blocks: this.body() });
            break;
        }
        return { kind: 'branch', label: branches[0].label, text: squash(this.src.slice(begin, this.at)),
            from: this.lineAt(begin), to: this.lineAt(this.at - 1), branches };
    }

    switchBlock(begin: number): CodeBlock {
        this.at += 6;
        this.skip();
        const on = squash(this.balanced());
        this.skip();
        const branches: Array<{ label: string; blocks: CodeBlock[] }> = [];
        if (this.src[this.at] === '{') {
            this.at++;
            for (;;) {
                this.skip();
                if (this.at >= this.src.length || this.src[this.at] === '}') { this.at++; break; }
                const word = this.word();
                if (word === 'case' || word === 'default') {
                    const colon = this.src.indexOf(':', this.at);
                    branches.push({ label: squash(this.src.slice(this.at, colon)), blocks: [] });
                    this.at = colon + 1;
                    continue;
                }
                const block = this.statement();
                if (!branches.length) { branches.push({ label: 'case', blocks: [] }); }
                branches[branches.length - 1].blocks.push(block);
            }
        }
        branches.forEach(b => { b.blocks = mergeReads(b.blocks); });
        return { kind: 'branch', label: `switch (${on})`, text: squash(this.src.slice(begin, this.at)),
            from: this.lineAt(begin), to: this.lineAt(this.at - 1), branches };
    }

    /** Up to the statement's semicolon (outside brackets and strings). */
    simple(begin: number): CodeBlock {
        for (; this.at < this.src.length; this.at++) {
            const c = this.src[this.at];
            if (c === '"' || c === '\'') { this.string(c); continue; }
            if (c === '(' || c === '[' || c === '{') { this.balanced(); this.at--; continue; }
            if (c === ';' || c === '}') { break; }
        }
        if (this.src[this.at] === ';') { this.at++; }
        const text = squash(this.src.slice(begin, this.at));
        return { ...named(text), text, from: this.lineAt(begin), to: this.lineAt(this.at - 1) };
    }
}

/** A statement's block: a Power API call by its name, anything else grey C++. */
export function named(text: string): { kind: BlockKind; label: string } {
    let m: RegExpExecArray | null;
    if ((m = /shield\.sensors\.getLatestValue\s*\(\s*(\w+)\s*\)/.exec(text))) {
        return { kind: 'api', label: `Read ${m[1]}` };
    }
    if ((m = /shield\.power\.setDutyCycle\s*\(\s*(\w+)/.exec(text))) {
        return { kind: 'api', label: `Duty cycle ${m[1]}` };
    }
    if ((m = /shield\.power\.(start|stop)\s*\(\s*(\w*)/.exec(text))) {
        return { kind: 'api', label: `${m[1] === 'start' ? 'Start' : 'Stop'} PWM${m[2] ? ' ' + m[2] : ''}` };
    }
    if ((m = /shield\.power\.(\w+)/.exec(text))) {
        return { kind: 'api', label: `Power ${m[1]}` };
    }
    if ((m = /spin\.pwm\.(\w+)/.exec(text))) {
        return { kind: 'api', label: `PWM ${m[1]}` };
    }
    if ((m = /\b(\w+)\.calculateWithReturn\s*\(/.exec(text)) || /\bpid\w*\.\w+\s*\(/i.test(text)) {
        return { kind: 'api', label: `PID${m ? ' ' + m[1] : ''}` };
    }
    if (/\bthingset\w*\s*\(|\bThingSet\b/i.test(text)) {
        return { kind: 'api', label: 'ThingSet' };
    }
    if ((m = /shield\.sensors\.(\w+)/.exec(text))) {
        return { kind: 'api', label: `Sensors ${m[1]}` };
    }
    return { kind: 'cpp', label: 'C++' };
}

/** `x = read(I1_LOW); if (x != NO_VALUE) I1 = x;`: one block, "Read I1_LOW → I1". */
export function mergeReads(blocks: CodeBlock[]): CodeBlock[] {
    const out: CodeBlock[] = [];
    for (let i = 0; i < blocks.length; i++) {
        const read = blocks[i], guard = blocks[i + 1];
        const variable = /^(\w+)\s*=\s*shield\.sensors\.getLatestValue/.exec(read.text)?.[1];
        const only = guard?.kind === 'branch' && guard.branches?.length === 1 ? guard.branches[0] : undefined;
        const into = variable && only && new RegExp(`^if \\(${variable} != NO_VALUE\\)$`).test(only.label) && only.blocks.length === 1
            ? new RegExp(`^(\\w+)\\s*=\\s*${variable}\\s*;$`).exec(only.blocks[0].text)?.[1] : undefined;
        if (read.kind === 'api' && into) {
            out.push({ ...read, label: `${read.label} → ${into}`, text: `${read.text} ${guard.text}`, to: guard.to });
            i++;
            continue;
        }
        out.push(read);
    }
    return out;
}

/** Every block, depth first. */
export function allBlocks(blocks: CodeBlock[]): CodeBlock[] {
    return blocks.flatMap(b => [b, ...allBlocks(b.blocks ?? []), ...(b.branches ?? []).flatMap(br => allBlocks(br.blocks))]);
}

/** The lines of the task that carry code (not blank, not only a comment, not only braces) and no block covers. */
export function uncovered(source: string, task: CriticalTask): number[] {
    const covered = new Set<number>();
    for (const b of task.blocks) {
        for (let l = b.from; l <= b.to; l++) { covered.add(l); }
    }
    const lines = source.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).split('\n');
    const out: number[] = [];
    for (let l = task.from + 1; l < task.to; l++) {
        const code = (lines[l - 1] ?? '').replace(/\/\/.*$/, '');
        if (/[^\s{};]/.test(code) && !covered.has(l)) { out.push(l); }
    }
    return out;
}

/** The times the view shows (ADR 0036: measured only): one state of the newest record. */
export interface BlockTimes {
    state: string;
    total: number;
    worst: number | undefined;
    budget: number | null;
    period: number | null;
    /** Core's groups before and after the user's code (safety, ADC, sensor reads; PWM writes; not probed). */
    before: TimingSegment[];
    after: TimingSegment[];
    /** By section name, and the rest of the task (outside every section). */
    sections: Record<string, number>;
    rest: number;
}

/** The slowest state's times: the one the record's headline names (where the worst tick is highest). */
export function blockTimes(record: TimingRecord | undefined): BlockTimes | undefined {
    if (!record) {
        return undefined;
    }
    const worstOf = (s: string) => (record.report?.states?.[s] as { total?: { worst_us?: number } } | undefined)?.total?.worst_us;
    const states = record.states.filter(s => record.segments[s]);
    if (!states.length) {
        return undefined;
    }
    const state = states.reduce((a, b) => (worstOf(b) ?? 0) > (worstOf(a) ?? 0) ? b : a, states[0]);
    const segs = record.segments[state];
    const sections: Record<string, number> = {};
    let rest = 0;
    for (const s of segs.filter(x => x.group === 'user')) {
        if (s.name === 'rest of task') { rest += s.mean_us; } else { sections[s.name] = s.mean_us; }
    }
    const userAt = segs.findIndex(s => s.group === 'user');
    const lastUser = segs.length - 1 - [...segs].reverse().findIndex(s => s.group === 'user');
    return {
        state, total: segs.reduce((a, s) => a + s.mean_us, 0), worst: worstOf(state), budget: record.budget_us, period: record.period_us,
        before: segs.slice(0, userAt < 0 ? segs.length : userAt).filter(s => s.group !== 'user'),
        after: userAt < 0 ? [] : segs.slice(lastUser + 1), sections, rest,
    };
}
