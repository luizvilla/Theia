// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W0 (#86): a test sequence as a tree, in the look chosen for Q289
// (docs/design/prototype-blockly-levels.html). Blockly draws it; this module holds
// what both the editor and the tests need without a browser: the blocks' sentences,
// the prototype's sequence and palette, the tree as the prototype prints it, and the
// conversion to and from the `.blockly` file (Blockly's own JSON).

export type StepKind = 'set' | 'wait' | 'instr' | 'cap' | 'mon' | 'ask' | 'check';
export type LevelKind = 'seq' | 'power' | 'loop';
export type SequenceKind = StepKind | LevelKind;

/** A step, or a level (the sequence, a power block, a loop) with the steps lying on it. */
export interface SequenceNode {
    kind: SequenceKind;
    /** The sentence, with chips: {v:value} {x:variable} {c:captured signal} {m:monitored signal}. */
    text: string;
    /** W4: what the person typed in the block's fields; the sentence is made from them (sequence-steps.ts). */
    fields?: Record<string, string>;
    kids?: SequenceNode[];
}

export const LEVELS: readonly LevelKind[] = ['seq', 'power', 'loop'];
export const isLevel = (kind: SequenceKind): kind is LevelKind => (LEVELS as readonly string[]).includes(kind);

/** A level's footer: the sequence ends with its report, power with switching off. */
export const FOOT: Record<LevelKind, string> = {
    seq: 'Report: three curves per step',
    power: 'Power off',
    loop: 'End of the loop',
};

export type ChipKind = 'v' | 'x' | 'c' | 'm';
export type Token = { chip?: undefined; text: string } | { chip: ChipKind; text: string };

/** "Set {v:duty} to {v:0.5}" → words and chips, in order. Blank words are dropped. */
export function tokens(text: string): Token[] {
    const out: Token[] = [];
    const re = /\{([vxcm]):([^}]*)\}/g;
    let at = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
        const words = text.slice(at, m.index).trim();
        if (words) {
            out.push({ text: words });
        }
        out.push({ chip: m[1] as ChipKind, text: m[2] });
        at = m.index + m[0].length;
    }
    const rest = text.slice(at).trim();
    if (rest) {
        out.push({ text: rest });
    }
    return out;
}

export const plain = (text: string): string => text.replace(/\{[vxcm]:([^}]*)\}/g, '$1');

/** The tree as the prototype's state panel prints it, so both can be compared line by line. */
export function dump(node: SequenceNode, depth = 0): string {
    const pad = '  '.repeat(depth);
    if (!node.kids) {
        return `${pad}· ${plain(node.text)}\n`;
    }
    return `${pad}▼ ${plain(node.text)}\n` + node.kids.map(k => dump(k, depth + 1)).join('')
        + `${pad}▲ ${footText(node)}\n`;
}

/** A level's footer; a sequence with a named record (W4) reports it. */
export function footText(node: SequenceNode): string {
    return node.kind === 'seq' && node.fields?.record ? `Report: ${node.fields.record}` : FOOT[node.kind as LevelKind];
}

export const hasPower = (node: SequenceNode): boolean => node.kind === 'power' || (node.kids ?? []).some(hasPower);

const step = (kind: StepKind, text: string): SequenceNode => ({ kind, text });
const level = (kind: LevelKind, text: string, kids: SequenceNode[]): SequenceNode => ({ kind, text, kids });

/** The prototype's sequence: the capture procedure, load steps 2 → 4 A. */
export const PROTOTYPE_SEQUENCE: SequenceNode = level('seq', 'Setup check', [
    level('power', 'With the power on', [
        step('set', 'Set {v:reference} to {v:12 V}'),
        step('wait', 'Wait {v:200 ms}'),
        level('loop', 'For each {x:I_load} in {v:2 A, 4 A}', [
            step('instr', 'Load on LOW1: set current to {x:I_load}'),
            step('cap', 'Capture {c:V_LOW1} {c:I_LOW1}'),
        ]),
        step('mon', 'Monitor {m:V_HIGH} while it runs'),
        step('ask', 'Ask: {v:"Load back to 2 A?"}'),
    ]),
]);

/** The prototype's palette, in its order. */
export const PROTOTYPE_PALETTE: SequenceNode[] = [
    step('set', 'Set {v:duty} to {v:0.5}'),
    step('wait', 'Wait {v:100 ms}'),
    step('instr', 'Source: set voltage to {v:24 V}'),
    step('cap', 'Capture {c:V_LOW1}'),
    step('mon', 'Monitor {m:I_HIGH}'),
    step('ask', 'Ask: {v:"Probe on?"}'),
    level('loop', 'Repeat {v:3} times', []),
    level('power', 'With the power on', []),
];

// The .blockly file: Blockly's workspace JSON (serialization.workspaces.save). Block types are
// `ownstudio_<kind>`; the sentence is the block's extra state; a level's steps hang from STEPS.

export const BLOCK_PREFIX = 'ownstudio_';
export const STEPS_INPUT = 'STEPS';

export interface BlocklyBlockState {
    type: string;
    id?: string;
    x?: number;
    y?: number;
    deletable?: boolean;
    movable?: boolean;
    extraState?: { text: string; fields?: Record<string, string> };
    inputs?: Record<string, { block?: BlocklyBlockState }>;
    next?: { block?: BlocklyBlockState };
}

export interface BlocklyWorkspaceState {
    blocks?: { languageVersion: number; blocks: BlocklyBlockState[] };
    [other: string]: unknown;
}

export const blockType = (kind: SequenceKind): string => BLOCK_PREFIX + kind;

export function kindOf(type: string): SequenceKind | undefined {
    const kind = type.startsWith(BLOCK_PREFIX) ? type.slice(BLOCK_PREFIX.length) : '';
    return (['set', 'wait', 'instr', 'cap', 'mon', 'ask', 'check', ...LEVELS] as string[]).includes(kind) ? kind as SequenceKind : undefined;
}

/** One block (and the steps after it, as Blockly's `next` chain). */
export function toBlockState(nodes: SequenceNode[]): BlocklyBlockState | undefined {
    const [first, ...rest] = nodes;
    if (!first) {
        return undefined;
    }
    const state: BlocklyBlockState = {
        type: blockType(first.kind), extraState: first.fields ? { text: first.text, fields: first.fields } : { text: first.text },
    };
    if (first.kids) {
        const inner = toBlockState(first.kids);
        state.inputs = inner ? { [STEPS_INPUT]: { block: inner } } : {};
    }
    const next = toBlockState(rest);
    if (next) {
        state.next = { block: next };
    }
    return state;
}

/** The workspace of one sequence: its outer level, which cannot be moved or deleted. */
export function toWorkspaceState(sequence: SequenceNode): BlocklyWorkspaceState {
    const top = toBlockState([sequence])!;
    return { blocks: { languageVersion: 0, blocks: [{ ...top, x: 0, y: 0, deletable: false, movable: false }] } };
}

function fromChain(state: BlocklyBlockState | undefined): SequenceNode[] {
    const out: SequenceNode[] = [];
    for (let b = state; b; b = b.next?.block) {
        const kind = kindOf(b.type);
        if (!kind) {
            throw new Error(`not a sequence block: ${b.type}`);
        }
        const node: SequenceNode = { kind, text: b.extraState?.text ?? '' };
        if (b.extraState?.fields) {
            node.fields = b.extraState.fields;
        }
        if (isLevel(kind)) {
            node.kids = fromChain(b.inputs?.[STEPS_INPUT]?.block);
        }
        out.push(node);
    }
    return out;
}

/** The sequence in a `.blockly` file: its one `seq` block. Blocks left lying beside it are not part of it. */
export function fromWorkspaceState(state: BlocklyWorkspaceState): SequenceNode {
    const tops = (state.blocks?.blocks ?? []).flatMap(b => fromChain(b));
    const sequence = tops.find(n => n.kind === 'seq');
    if (!sequence) {
        throw new Error('this file holds no sequence (no Setup check block)');
    }
    return sequence;
}

/**
 * Right edge "by level, with loops" (Q289 note, point 7): the items lying on one level end on one
 * line, the widest of them. `natural` is each item's own width; the result is each item's width.
 */
export function evenWidths(natural: number[]): number[] {
    const widest = natural.length ? Math.max(...natural) : 0;
    return natural.map(() => widest);
}
