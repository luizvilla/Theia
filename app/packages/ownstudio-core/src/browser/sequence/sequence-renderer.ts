// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W0 (#86): a Blockly renderer of our own for the block look chosen in Q289
// (decision log, note on Q289; docs/design/prototype-blockly-levels.html, which this copies):
//
// 1. A level (the sequence, power, a loop) is a column: its header, the band its steps lie
//    on and its footer are one rectangle of one width and one colour. Its steps lie on it,
//    20 px in, and stick out to the right. Each layer casts a small shadow (CSS).
// 2. Steps are grey with a 5 px coloured left edge by family; measurements take the probe
//    colours. Shapes: a pill for wait, a dashed bubble for ask. No notches.
// 3. Right edge by level: the steps and loops lying on one level end on one line
//    (`justify` sets each block's width; the renderer draws it).
//
// Sizes are the prototype's CSS: a step is 12 px text on a 17.4 px line, 5 px above and
// below, 8 px left and 10 px right, a 1.5 px border; items on a level are 4 px apart.
import * as Blockly from 'blockly/core';
import { LevelKind, SequenceKind, isLevel, kindOf, plain } from '../../common/sequence.js';

export const RENDERER_NAME = 'ownstudio';

/** Space under each block that is not drawn: the prototype's 2 px margins above and below. */
export const GAP = 4;
export const INDENT = 20;
const LINE = 17.4;          // 12 px × line-height 1.45
const FOOT_LINE = 15.95;    // 11 px footer text
const PAD_Y = 5;
const PAD_LEFT = 8;
const PAD_RIGHT = 10;
const BORDER = 1.5;
const EDGE = 5;
const BODY_TOP = 5;         // the band's 3 px padding and the first step's 2 px margin
const BODY_BOTTOM = 1;      // the band's 3 px padding, less the last step's 2 px already in its gap

/** The 5 px left edge, by family (Q289 note, point 4). Levels other than the sequence have none. */
export const EDGE_COLOUR: Partial<Record<SequenceKind, string>> = {
    set: '#e2ebe8', instr: '#e2ebe8', wait: '#7d8f89', ask: '#b49cf0',
    cap: '#e0a526', mon: '#4aa3e0',
    check: '#5cc489',     // W4: a check passes or fails; green as the verdicts
    // No edge on the setup check and the report: the prototype's look, kept by Luiz after W0
    // (decision log, note after round 38), where Q289's point 4 said green.
};
export const FILL: Record<SequenceKind, string> = {
    set: '#3a4744', wait: '#3a4744', instr: '#3a4744', cap: '#3a4744', mon: '#3a4744', check: '#3a4744', ask: '#3a474400',     // ask: see-through, yet it takes the pointer (fill none would not)
    seq: '#2c3a37', power: '#b84a12', loop: '#6b7a74',
};
const STROKE: Partial<Record<SequenceKind, string>> = {
    set: '#8fa39c', wait: '#8fa39c', instr: '#8fa39c', cap: '#8fa39c', mon: '#8fa39c', check: '#8fa39c', ask: '#8fa39c', seq: '#4a5a56',
};

/** What the renderer needs to know of a block, kept on the block itself. */
export interface SequenceBlockLook {
    kind: SequenceKind;
    /** The block's own width, before `justify` evens it with its neighbours. */
    naturalWidth?: number;
    /** The width `justify` gave it: the right edge of its level. */
    evenWidth?: number;
}
export const look = (block: Blockly.BlockSvg): SequenceBlockLook | undefined => (block as unknown as { ownstudio?: SequenceBlockLook }).ownstudio;
const kindOfBlock = (block: Blockly.BlockSvg): SequenceKind | undefined => look(block)?.kind ?? kindOf(block.type);

const hasBorder = (kind: SequenceKind) => !!STROKE[kind];
const leftInset = (kind: SequenceKind) => (EDGE_COLOUR[kind] ? EDGE : hasBorder(kind) ? BORDER : 0) + PAD_LEFT;
const rightInset = (kind: SequenceKind) => (hasBorder(kind) ? BORDER : 0) + PAD_RIGHT;
const padTop = (kind: SequenceKind) => (hasBorder(kind) ? BORDER : 0) + PAD_Y;

export const SELECTED_COLOUR = '#e2ebe8';

export class SequenceConstants extends Blockly.blockRendering.ConstantProvider {
    /** Blockly's selection and focus are yellow, as the drop line: light here, so the two never mix. */
    protected override getCSS_(selector: string): string[] {
        return super.getCSS_(selector).map(rule => rule.replace(/#fc3/g, SELECTED_COLOUR).replace('stroke-width: 3px', 'stroke-width: 2px'));
    }

    constructor() {
        super();
        this.NOTCH_WIDTH = 0;
        this.NOTCH_HEIGHT = 0;
        this.CORNER_RADIUS = 4;
        this.MIN_BLOCK_WIDTH = 0;
        this.MIN_BLOCK_HEIGHT = 0;
        this.TOP_ROW_MIN_HEIGHT = 0;
        this.BOTTOM_ROW_MIN_HEIGHT = 0;
        this.TOP_ROW_PRECEDES_STATEMENT_MIN_HEIGHT = 0;
        this.BOTTOM_ROW_AFTER_STATEMENT_MIN_HEIGHT = 0;
        this.STATEMENT_BOTTOM_SPACER = 0;
        this.STATEMENT_INPUT_PADDING_LEFT = INDENT;
        this.ADD_START_HATS = false;
        this.FIELD_TEXT_FONTSIZE = 12;
        this.FIELD_TEXT_FONTFAMILY = 'Inter, system-ui, sans-serif';
        this.FIELD_TEXT_BASELINE_CENTER = true;
    }

    override init(): void {
        super.init();
        this.EMPTY_STATEMENT_INPUT_HEIGHT = 22;     // the prototype's empty band: min-height 22 px
        this.STATEMENT_INPUT_NOTCH_OFFSET = 0;
        this.NOTCH_OFFSET_LEFT = 0;
    }
}

export class SequenceRenderInfo extends Blockly.thrasos.RenderInfo {
    protected get kind(): SequenceKind {
        return kindOfBlock(this.block_) ?? 'set';
    }

    protected isFooter(row: Blockly.blockRendering.Row): boolean {
        const input = (row as Blockly.blockRendering.InputRow).elements.find(e => Blockly.blockRendering.Types.isField(e)) as Blockly.blockRendering.Field | undefined;
        return input?.parentInput.name === 'FOOT';
    }

    override getInRowSpacing_(prev: Blockly.blockRendering.Measurable | null, next: Blockly.blockRendering.Measurable | null): number {
        const T = Blockly.blockRendering.Types;
        const inRow = (m: Blockly.blockRendering.Measurable | null) => !m || T.isField(m) || T.isStatementInput(m);
        if (!inRow(prev) || !inRow(next)) {
            return super.getInRowSpacing_(prev, next);
        }
        if (!prev) {
            return next && T.isStatementInput(next) ? INDENT : leftInset(this.kind);
        }
        if (!next) {
            return T.isStatementInput(prev) ? 0 : rightInset(this.kind);
        }
        const icon = (m: Blockly.blockRendering.Measurable) => (m as Blockly.blockRendering.Field).field instanceof Blockly.FieldImage;
        return icon(prev) ? 7 : 3.5;     // the prototype's gap after the icon; a space between words and chips
    }

    override getSpacerRowHeight_(prev: Blockly.blockRendering.Row, next: Blockly.blockRendering.Row): number {
        const kind = this.kind;
        const border = hasBorder(kind) ? BORDER : 0;
        if (next.hasStatement && !prev.hasStatement) {
            return PAD_Y + border + BODY_TOP;            // the header's bottom padding, then the band's top
        }
        if (prev.hasStatement && !next.hasStatement && !Blockly.blockRendering.Types.isBottomRow(next)) {
            return BODY_BOTTOM + PAD_Y + border;         // the band's bottom, then the footer's top padding
        }
        return 0;                                        // the top and bottom rows hold the outer padding
    }

    override computeBounds_(): void {
        super.computeBounds_();
        for (const row of this.rows) {
            if (Blockly.blockRendering.Types.isInputRow(row) && !row.hasStatement) {
                // the prototype's line height, whatever Blockly measures for its text and image fields
                row.height = this.isFooter(row) ? Math.max(FOOT_LINE, 16) : LINE;
            }
        }
        const state = look(this.block_);
        if (state) {
            state.naturalWidth = this.width;
            if (state.evenWidth && state.evenWidth > this.width) {
                this.widthWithChildren += state.evenWidth - this.width;
                this.width = state.evenWidth;
            }
        }
    }

    override finalize_(): void {
        const kind = this.kind;
        const border = hasBorder(kind) ? BORDER : 0;
        this.topRow.height = padTop(kind);
        this.topRow.ascenderHeight = 0;
        this.bottomRow.height = PAD_Y + border + (kind === 'seq' ? 0 : GAP);
        this.bottomRow.descenderHeight = 0;
        super.finalize_();
    }
}

let edgeIds = 0;

export class SequencePathObject extends Blockly.blockRendering.PathObject {
    readonly edge: SVGPathElement;
    readonly lines: SVGPathElement;
    readonly hint: SVGTextElement;
    protected readonly clip: SVGClipPathElement;
    protected readonly clipRect: SVGRectElement;

    constructor(root: SVGElement, style: Blockly.Theme.BlockStyle, constants: Blockly.blockRendering.ConstantProvider) {
        super(root, style, constants);
        const svg = (tag: string, attrs: Record<string, string>, parent: Element) => Blockly.utils.dom.createSvgElement(tag, attrs, parent);
        const id = `ownstudio-edge-${++edgeIds}`;     // Blockly's ids hold characters url(#…) does not accept
        this.clip = svg('clipPath', { id }, root) as unknown as SVGClipPathElement;
        this.clipRect = svg('rect', { x: '0', y: '0', width: String(EDGE), height: '0' }, this.clip) as unknown as SVGRectElement;
        this.edge = svg('path', { class: 'ownstudio-seq-edge', 'clip-path': `url(#${id})` }, root) as unknown as SVGPathElement;
        this.lines = svg('path', { class: 'ownstudio-seq-lines' }, root) as unknown as SVGPathElement;
        this.hint = svg('text', { class: 'ownstudio-seq-hint', 'dominant-baseline': 'central' }, root) as unknown as SVGTextElement;
        // Behind the fields, in front of the block's own shape.
        root.insertBefore(this.hint, this.svgPath.nextSibling);
        root.insertBefore(this.lines, this.svgPath.nextSibling);
        root.insertBefore(this.edge, this.svgPath.nextSibling);
        this.setClass_('ownstudio-seq-block', true);
    }

    override applyColour(block: Blockly.BlockSvg): void {
        super.applyColour(block);
        const kind = kindOfBlock(block) ?? 'set';
        this.svgPath.setAttribute('fill', FILL[kind]);
        this.svgPath.setAttribute('stroke', STROKE[kind] ?? 'none');
        this.svgPath.setAttribute('stroke-width', String(BORDER));
        this.svgPath.setAttribute('stroke-dasharray', kind === 'ask' ? '4 3' : 'none');
        this.edge.setAttribute('fill', EDGE_COLOUR[kind] ?? 'none');
        this.lines.setAttribute('stroke', STROKE[kind] ?? 'none');
        this.setClass_(`ownstudio-seq-${kind}`, true);
    }

    /** The edge: the block's own outline, cut to the 5 px on the left, over the given heights. */
    setEdge(outline: string, segments: [number, number][]): void {
        this.edge.setAttribute('d', segments.length ? outline : '');
        const [first, last] = [segments[0], segments[segments.length - 1]];
        if (segments.length === 2) {
            // the sequence: green on its header and its footer, not on the band between
            this.clip.innerHTML = '';
            for (const [top, bottom] of segments) {
                Blockly.utils.dom.createSvgElement('rect', { x: 0, y: top, width: EDGE, height: bottom - top }, this.clip);
            }
        } else if (first) {
            this.clipRect.setAttribute('y', String(first[0]));
            this.clipRect.setAttribute('height', String(last[1] - first[0]));
        }
    }
}

export class SequenceDrawer extends Blockly.blockRendering.Drawer {
    declare info_: SequenceRenderInfo;

    /** The whole block is one rectangle: a step, or a level's header, band and footer. */
    protected override drawOutline_(): void {
        const kind = kindOfBlock(this.block_) ?? 'set';
        const w = this.info_.width;
        const h = this.info_.height - (kind === 'seq' ? 0 : GAP);
        const r = kind === 'wait' ? h / 2 : 4;
        const [tl, tr, br, bl] = kind === 'ask' ? [12, 12, 12, 2] : [r, r, r, r];
        this.outlinePath_ = roundedRect(w, h, tl, tr, br, bl);
        this.inlinePath_ = '';
        // Blockly places the connections while drawing its own outline: do it here instead.
        this.positionPreviousConnection_();
        this.positionNextConnection_();
        for (const row of this.info_.rows) {
            if (row.hasStatement) {
                this.positionStatementInputConnection_(row);
            }
        }
    }

    protected override drawInternals_(): void {
        super.drawInternals_();
        const block = this.block_;
        const kind = kindOfBlock(block) ?? 'set';
        const path = block.pathObject as SequencePathObject;
        const h = this.info_.height - (kind === 'seq' ? 0 : GAP);
        const rows = this.info_.rows;
        const statement = rows.find(r => r.hasStatement);
        // where the header ends and the footer begins: the band is the statement row and its padding
        const headEnd = statement ? statement.yPos - BODY_TOP : h;
        const footStart = statement ? statement.yPos + statement.height + BODY_BOTTOM : h;
        const segments: [number, number][] = !EDGE_COLOUR[kind] ? [] : kind === 'seq' ? [[0, headEnd], [footStart, h]] : [[0, h]];
        path.setEdge(this.outlinePath_, segments);
        path.lines.setAttribute('d', kind === 'seq' && statement ? `M 0 ${headEnd} H ${this.info_.width} M 0 ${footStart} H ${this.info_.width}` : '');
        const empty = statement && isLevel(kind) && !block.getInput('STEPS')?.connection?.targetBlock();
        path.hint.textContent = empty ? 'drop steps here' : '';
        if (empty) {
            path.hint.setAttribute('x', String(INDENT + 4));
            path.hint.setAttribute('y', String(statement.yPos + statement.height / 2));
        }
        // for the tests: where the header and the footer are, in the block's own coordinates
        const root = block.getSvgRoot();
        root.setAttribute('data-seq-kind', kind);
        root.setAttribute('data-seq-text', plain((block as unknown as { ownstudio?: { text?: string } }).ownstudio?.text ?? ''));
        if (isLevel(kind as LevelKind)) {
            root.setAttribute('data-head-end', String(headEnd));
            root.setAttribute('data-foot-start', String(footStart));
        }
        root.setAttribute('data-drawn-height', String(h));
    }
}

function roundedRect(w: number, h: number, tl: number, tr: number, br: number, bl: number): string {
    return `M ${tl} 0 H ${w - tr} A ${tr} ${tr} 0 0 1 ${w} ${tr} V ${h - br} A ${br} ${br} 0 0 1 ${w - br} ${h}`
        + ` H ${bl} A ${bl} ${bl} 0 0 1 0 ${h - bl} V ${tl} A ${tl} ${tl} 0 0 1 ${tl} 0 Z`;
}

export class SequenceRenderer extends Blockly.thrasos.Renderer {
    protected override makeConstants_(): SequenceConstants {
        return new SequenceConstants();
    }

    protected override makeRenderInfo_(block: Blockly.BlockSvg): SequenceRenderInfo {
        return new SequenceRenderInfo(this, block);
    }

    protected override makeDrawer_(block: Blockly.BlockSvg, info: Blockly.blockRendering.RenderInfo): SequenceDrawer {
        return new SequenceDrawer(block, info as SequenceRenderInfo);
    }

    override makePathObject(root: SVGElement, style: Blockly.Theme.BlockStyle): SequencePathObject {
        return new SequencePathObject(root, style, this.getConstants());
    }
}

let registered = false;
export function registerSequenceRenderer(): void {
    if (!registered) {
        Blockly.blockRendering.register(RENDERER_NAME, SequenceRenderer);
        registered = true;
    }
}

/**
 * Right edge by level, with loops (Q289 note, point 7): on each level, every block lying on it
 * ends on one line, the widest block's. Each level has its own line, so an inner loop can end
 * further right than the loop holding it. In the palette, the steps (not the levels) share one.
 * Returns the blocks whose width changed; they need drawing again.
 */
export function justify(workspace: Blockly.WorkspaceSvg, paletteSteps = false): Blockly.BlockSvg[] {
    const changed: Blockly.BlockSvg[] = [];
    const even = (items: Blockly.BlockSvg[]) => {
        const natural = items.map(b => look(b)?.naturalWidth ?? 0);
        const widest = Math.max(0, ...natural);
        for (const b of items) {
            const state = look(b);
            if (state && state.evenWidth !== widest) {
                state.evenWidth = widest;
                changed.push(b);
            }
        }
    };
    if (paletteSteps) {
        even(workspace.getTopBlocks(false).filter(b => !isLevel(kindOfBlock(b) ?? 'set')));
        return changed;
    }
    for (const block of workspace.getAllBlocks(false)) {
        const first = block.getInput('STEPS')?.connection?.targetBlock() as Blockly.BlockSvg | null | undefined;
        const items: Blockly.BlockSvg[] = [];
        for (let b = first; b; b = b.getNextBlock()) {
            items.push(b);
        }
        even(items);
    }
    for (const top of workspace.getTopBlocks(false)) {
        const state = look(top);
        if (state?.evenWidth !== undefined && !top.getSurroundParent() && kindOfBlock(top) !== 'seq' && top.isInFlyout === false) {
            state.evenWidth = undefined;      // a loose block (being dragged) has its own width
            changed.push(top);
        }
    }
    return changed;
}
