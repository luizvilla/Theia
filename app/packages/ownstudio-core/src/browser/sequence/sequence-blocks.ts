// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W0 (#86): the blocks of the prototype, drawn by the sequence renderer.
// Each block is built from its sentence ("Set {v:duty} to {v:0.5}"), kept as the block's
// extra state. W4 (#90): a block with fields (the eleven blocks) makes its sentence from them,
// and each of its chips edits one field.
import * as Blockly from 'blockly/core';
import {
    ChipKind, SequenceKind, StepKind, footText, STEPS_INPUT, blockType, isLevel, kindOf, plain, tokens
} from '../../common/sequence.js';
import { look } from './sequence-renderer.js';
import { chipFields, sentence } from '../../common/sequence-steps.js';
import { SingleStepDragStrategy } from './sequence-drag.js';

// The prototype's icons (set B1, objects), as 24×24 strokes.
const ICON: Record<string, string> = {
    setup: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.5h6V4M8.5 13l2.5 2.5 4.5-5"/>',
    power: '<path d="M13 2L5 13h6l-1 9 8-11h-6z"/>',
    set: '<path d="M3 12h18"/><circle cx="14" cy="12" r="3"/>',
    wait: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    loop: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
    instr: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>',
    cap: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M5 15h3l2-7 3 9 2-5h4"/>',
    mon: '<path d="M3 17a9 9 0 0 1 18 0"/><path d="M12 17l4-5"/><circle cx="12" cy="17" r="1.2"/>',
    ask: '<circle cx="9" cy="7" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M17.5 7.5a2.5 2.5 0 1 1 3 2.4c-.6.2-1 .7-1 1.3v.6M19.5 15v.2"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
    report: '<path d="M6 2h9l4 4v16H6z"/><path d="M15 2v4h4M9 12h7M9 16h7M9 8h3"/>',
};
const ICON_COLOUR: Record<string, string> = { cap: '#e0a526', mon: '#4aa3e0' };

function icon(name: string): Blockly.FieldImage {
    const colour = ICON_COLOUR[name] ?? '#ffffff';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="1.8"`
        + ` stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`;
    return new Blockly.FieldImage(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, 16, 16, '');
}

/** What a chip edits (W4): a field of its block; a signal chip edits its own place in the list. */
export interface ChipEdit {
    field: string;
    /** For a signal list: which signal this chip is. */
    index?: number;
    onEdit(value: string, done: boolean): void;
}

/** A value, a variable or a signal, drawn as the prototype's chips; editable when it holds a field (W4). */
export class FieldChip extends Blockly.FieldTextInput {
    override SERIALIZABLE = false;

    constructor(readonly chip: ChipKind, text: string, readonly edit?: ChipEdit) {
        super(text);
        this.EDITABLE = !!edit;
    }

    override initView(): void {
        this.createBorderRect_();
        this.createTextElement_();
        const group = this.getSvgRoot();
        group?.classList.add('ownstudio-chip', `ownstudio-chip-${this.chip}`);
        if (this.edit) {
            group?.classList.add('ownstudio-chip-editable');
            group?.setAttribute('data-field', this.edit.field);
        }
    }

    /** A question shows in quotes; it is typed without them. */
    protected override getText_(): string | null {
        const value = this.getValue() ?? '';
        return this.edit?.field === 'question' && !this.isBeingEdited_ ? `"${value}"` : value;
    }

    protected override doValueUpdate_(value: string): void {
        super.doValueUpdate_(value);
        this.edit?.onEdit(value, false);
    }

    override onFinishEditing_(value: string): void {
        this.edit?.onEdit(value, true);
    }

    /** W4: a refused value is drawn in red, with its sentence as the chip's tooltip. */
    refuse(sentence: string | undefined): void {
        this.getSvgRoot()?.classList.toggle('ownstudio-chip-refused', !!sentence);
        this.setTooltip(sentence ?? '');
    }

    protected override updateSize_(): void {
        const text = this.textElement_;
        const width = text ? Blockly.utils.dom.getTextSize(text).width : 0;
        const border = this.chip === 'x' ? 1.3 : 0;
        const height = 15.2 + 2 * border;           // 10.5 px × 1.45
        this.size_ = new Blockly.utils.Size(Math.max(width + 12 + 2 * border, 18), height);
        text?.setAttribute('x', String(6 + border));
        text?.setAttribute('y', String(height / 2));
        const rect = this.borderRect_;
        if (rect) {
            const inset = border / 2;
            rect.setAttribute('x', String(inset));
            rect.setAttribute('y', String(inset));
            rect.setAttribute('width', String(this.size_.width - border));
            rect.setAttribute('height', String(height - border));
            const radius = String(this.chip === 'x' ? 4 : 9);
            rect.setAttribute('rx', radius);
            rect.setAttribute('ry', radius);
        }
    }
}

export type SequenceBlock = Blockly.BlockSvg & {
    ownstudio: { kind: SequenceKind; text: string; fields?: Record<string, string>; naturalWidth?: number; evenWidth?: number };
};

/** A chip's edit: the block's fields and sentence follow; a signal list is drawn again once typed. */
function chipEdit(block: SequenceBlock, field: string, index?: number): ChipEdit {
    return {
        field, index,
        onEdit: (value, done) => {
            if (field === 'signals' && !done) {
                return;     // a signal list changes once typed: its chip's place would move under the keystrokes
            }
            const fields = { ...block.ownstudio.fields };
            if (field === 'signals') {
                const list = (fields.signals ?? '').split(/[\s,]+/).filter(Boolean);
                list.splice(index ?? 0, 1, ...value.split(/[\s,]+/).filter(Boolean));
                fields.signals = list.join(' ');
            } else {
                fields[field] = value;
            }
            block.ownstudio.fields = fields;
            if (block.ownstudio.kind !== 'seq') {
                block.ownstudio.text = sentence(block.ownstudio.kind as StepKind, fields);
            }
            if (field === 'signals') {
                setTimeout(() => {
                    if (!block.isDisposed()) {
                        build(block);
                        block.queueRender();
                    }
                });
            }
        },
    };
}

function build(block: SequenceBlock): void {
    const { kind, text, fields } = block.ownstudio;
    for (const input of [...block.inputList]) {
        if (input.name !== STEPS_INPUT) {
            block.removeInput(input.name);
        }
    }
    const head = block.appendDummyInput('HEAD');
    head.appendField(icon(kind === 'seq' ? 'setup' : kind));
    const keys = fields ? chipFields(kind, fields) : [];
    let chip = 0;
    let signal = 0;
    for (const token of tokens(text)) {
        if (!token.chip) {
            head.appendField(new Blockly.FieldLabel(token.text, isLevel(kind) ? 'ownstudio-seq-head' : 'ownstudio-seq-words'));
            continue;
        }
        const field = keys[chip++];
        const edit = field ? chipEdit(block, field, field === 'signals' ? signal++ : undefined) : undefined;
        const value = field && field !== 'signals' ? fields?.[field] ?? token.text : token.text;
        head.appendField(new FieldChip(token.chip, value, edit));
    }
    if (isLevel(kind)) {
        if (!block.getInput(STEPS_INPUT)) {
            block.appendStatementInput(STEPS_INPUT);
        }
        const foot = block.appendDummyInput('FOOT');
        const footIcon = kind === 'seq' ? 'report' : kind === 'power' ? 'power' : undefined;
        if (footIcon) {
            foot.appendField(icon(footIcon));
        }
        if (kind === 'seq' && fields) {
            foot.appendField(new Blockly.FieldLabel('Report:', 'ownstudio-seq-foot'));
            foot.appendField(new FieldChip('v', fields.record ?? '', chipEdit(block, 'record')));
        } else {
            foot.appendField(new Blockly.FieldLabel(footText({ kind, text, fields }), 'ownstudio-seq-foot'));
        }
        block.moveInputBefore('HEAD', STEPS_INPUT);
    }
    block.setTooltip(plain(text));
}

/** W4: the block's refusals, drawn: its refused chips in red, a refusal of the whole block as a red outline. */
export function showRefusals(block: Blockly.BlockSvg, problems: { field?: string; sentence: string }[]): void {
    const chips = block.inputList.flatMap(i => i.fieldRow).filter((f): f is FieldChip => f instanceof FieldChip);
    for (const chip of chips) {
        chip.refuse(problems.find(p => p.field && p.field === chip.edit?.field)?.sentence);
    }
    const whole = problems.filter(p => !p.field || !chips.some(c => c.edit?.field === p.field));
    block.getSvgRoot().classList.toggle('ownstudio-refused', whole.length > 0);
    block.getSvgRoot().setAttribute('data-refusals', problems.map(p => p.sentence).join('\n'));
    block.setTooltip(problems.length ? problems.map(p => p.sentence).join('\n') : plain((block as SequenceBlock).ownstudio?.text ?? ''));
}

/**
 * W5 (frame 27): an instrument block says who sets its value on the board, after its sentence:
 * "· driver: none, so the person is asked", "· driver: SCPI 192.168.1.40:5025".
 */
export function showDriverNote(block: Blockly.BlockSvg, note: string): void {
    const head = block.getInput('HEAD');
    if (!head) {
        return;
    }
    const field = block.getField('DRIVER_NOTE') as Blockly.FieldLabel | null;
    const text = note ? `· ${note}` : '';
    if (field?.getValue() === text) {
        return;
    }
    if (field) {
        head.removeField('DRIVER_NOTE');
    }
    if (text) {
        head.appendField(new Blockly.FieldLabel(text, 'ownstudio-driver-note'), 'DRIVER_NOTE');
    }
    block.getSvgRoot().setAttribute('data-driver-note', note);
}

let registered = false;

/** Block types ownstudio_<kind>, one per family of the prototype. */
export function registerSequenceBlocks(): void {
    if (registered) {
        return;
    }
    registered = true;
    for (const kind of ['seq', 'power', 'loop', 'set', 'wait', 'instr', 'cap', 'mon', 'ask', 'check'] as SequenceKind[]) {
        Blockly.Blocks[blockType(kind)] = {
            init(this: SequenceBlock) {
                this.ownstudio = { kind, text: '' };
                // a step is dragged alone, as in the prototype; set here, never during a drag
                if (this.rendered !== undefined && typeof this.setDragStrategy === 'function') {
                    this.setDragStrategy(new SingleStepDragStrategy(this));
                }
                this.setColour('#3a4744');
                this.setInputsInline(true);
                if (kind !== 'seq') {
                    this.setPreviousStatement(true);
                    this.setNextStatement(true);
                }
            },
            saveExtraState(this: SequenceBlock) {
                const { text, fields } = this.ownstudio;
                return fields ? { text, fields } : { text };
            },
            loadExtraState(this: SequenceBlock, state: { text?: string; fields?: Record<string, string> }) {
                this.ownstudio.text = state.text ?? '';
                this.ownstudio.fields = state.fields;
                build(this);
            },
        };
    }
}

/** The text a block shows, as the prototype's tree prints it. */
export function blockText(block: Blockly.Block): string {
    const state = look(block as Blockly.BlockSvg) as { text?: string } | undefined;
    return plain(state?.text ?? '');
}

export const sequenceKind = (block: Blockly.Block): SequenceKind | undefined => kindOf(block.type);
