// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W0 (#86): dragging blocks as in the prototype.
// - A step is dragged alone (Blockly drags the steps after it too, unless Ctrl is held);
//   a level comes with the steps lying on it.
// - Where it would land is a yellow line, not a ghost block.
// - A power block never goes inside another (Q289 note, point 8): the line turns red and
//   says why, and the drop is refused. Two in a row are allowed.
import * as Blockly from 'blockly/core';
import { kindOf } from '../../common/sequence.js';

const isPowerBlock = (b: Blockly.Block | null | undefined) => !!b && kindOf(b.type) === 'power';

/** The block itself or any block lying on it is a power block. */
function holdsPower(block: Blockly.Block): boolean {
    if (isPowerBlock(block)) {
        return true;
    }
    for (const input of block.inputList) {
        for (let b = input.connection?.targetBlock(); b; b = b.getNextBlock()) {
            if (holdsPower(b)) {
                return true;
            }
        }
    }
    return false;
}

/** The level a block would lie on once joined to `target`. */
function levelAt(target: Blockly.Connection): Blockly.Block | null {
    const owner = target.getSourceBlock();
    const isStatementInput = target.type === Blockly.ConnectionType.NEXT_STATEMENT && target !== owner.nextConnection;
    return isStatementInput ? owner : owner.getSurroundParent();
}

function insidePower(target: Blockly.Connection): boolean {
    for (let level = levelAt(target); level; level = level.getSurroundParent()) {
        if (isPowerBlock(level)) {
            return true;
        }
    }
    return false;
}

export const POWER_REFUSED = 'Power is already on here';

interface Refusal { connection: Blockly.RenderedConnection; distance: number }

export class SequenceConnectionChecker extends Blockly.ConnectionChecker {
    /** Places refused by the power rule during the current drag step, for the drop line. */
    static refused: Refusal[] = [];

    override doDragChecks(a: Blockly.RenderedConnection, b: Blockly.RenderedConnection, distance: number): boolean {
        if (!super.doDragChecks(a, b, distance)) {
            return false;
        }
        if (holdsPower(a.getSourceBlock()) && insidePower(b)) {
            SequenceConnectionChecker.refused.push({ connection: b, distance });
            return false;
        }
        return true;
    }
}

/** The prototype's drop line: yellow where the block would land, red with a sentence where it may not. */
export class SequenceDropLine implements Blockly.IConnectionPreviewer {
    protected readonly line: SVGGElement;
    protected readonly bar: SVGRectElement;
    protected readonly words: SVGTextElement;
    protected readonly backing: SVGRectElement;

    constructor(protected readonly dragged: Blockly.BlockSvg) {
        this.line = Blockly.utils.dom.createSvgElement('g', { class: 'ownstudio-drop-line', display: 'none' }, this.layer()) as unknown as SVGGElement;
        this.bar = Blockly.utils.dom.createSvgElement('rect', { width: 120, height: 4, rx: 2, y: -2, class: 'ownstudio-drop-bar' }, this.line) as unknown as SVGRectElement;
        this.backing = Blockly.utils.dom.createSvgElement('rect', { class: 'ownstudio-drop-backing', height: 18, y: -9, rx: 3 }, this.line) as unknown as SVGRectElement;
        this.words = Blockly.utils.dom.createSvgElement('text', { y: 0, class: 'ownstudio-drop-words', 'dominant-baseline': 'central' }, this.line) as unknown as SVGTextElement;
        SequenceConnectionChecker.refused = [];
    }

    previewReplacement(draggedConn: Blockly.RenderedConnection, staticConn: Blockly.RenderedConnection): void {
        this.previewConnection(draggedConn, staticConn);
    }

    previewConnection(_draggedConn: Blockly.RenderedConnection, staticConn: Blockly.RenderedConnection): void {
        const closer = this.nearestRefusal();
        this.show(closer ?? staticConn, !!closer);
    }

    hidePreview(): void {
        const refusal = this.nearestRefusal();
        if (refusal) {
            this.show(refusal, true);
        } else {
            this.line.setAttribute('display', 'none');
        }
    }

    dispose(): void {
        this.line.remove();
        SequenceConnectionChecker.refused = [];
    }

    protected nearestRefusal(): Blockly.RenderedConnection | undefined {
        const refused = SequenceConnectionChecker.refused;
        SequenceConnectionChecker.refused = [];
        refused.sort((x, y) => x.distance - y.distance);
        return refused[0]?.connection;
    }

    protected show(at: Blockly.RenderedConnection, refused: boolean): void {
        this.line.setAttribute('display', 'inline');
        this.line.setAttribute('transform', `translate(${at.x},${at.y})`);
        this.line.classList.toggle('ownstudio-drop-refused', refused);
        this.words.textContent = refused ? POWER_REFUSED : '';
        // the reason beside the held block, which covers the line's left end
        const beside = this.dragged.getHeightWidth().width + 10;
        this.words.setAttribute('x', String(beside + 6));
        this.backing.setAttribute('x', String(beside));
        this.backing.setAttribute('width', refused ? String(this.words.getComputedTextLength() + 12) : '0');
        this.layer().appendChild(this.line);     // over the blocks, the held one too
    }

    /** Blockly's drag layer (over the held block, in workspace coordinates), or the canvas. */
    protected layer(): SVGGElement {
        const ws = this.dragged.workspace;
        return ws.getLayerManager()?.getDragLayer() ?? ws.getCanvas();
    }
}

/** A step is dragged alone, as in the prototype; Ctrl takes the steps after it too (Blockly's default inverted). */
export class SingleStepDragStrategy extends Blockly.dragging.BlockDragStrategy {
    protected override shouldHealStack(e: PointerEvent | KeyboardEvent | undefined): boolean {
        if (e instanceof PointerEvent) {
            return !(e.ctrlKey || e.metaKey);
        }
        return super.shouldHealStack(e);
    }
}
