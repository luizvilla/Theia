// SPDX-License-Identifier: LGPL-2.1-only
// What-if values (V3, Q256, storyboard frame 20): board.yaml's `hardware` holds the board's own L and C. A different
// value on the canvas is a what-if: predictions and simulations follow it, the board on the bench does not. It is
// marked violet on the canvas, named in every result's conditions, and one click puts the board's value back.
// The same rules as app/python/ownstudio_lab/what_if.py, which names it in a record's conditions.
import { eng } from './units.js';

export type WhatIfKey = 'inductance_H' | 'capacitance_F';
export const WHAT_IF_VALUES: { key: WhatIfKey; label: string; unit: string }[] = [
    { key: 'inductance_H', label: 'L', unit: 'H' },
    { key: 'capacitance_F', label: 'C', unit: 'F' },
];

export interface WhatIf { key: WhatIfKey; label: string; unit: string; value: number; board: number }

/** The board's own values from its description (board.yaml), only those it states. */
export function boardHardware(description: { hardware?: Record<string, unknown> } | undefined): Partial<Record<WhatIfKey, number>> {
    const own: Partial<Record<WhatIfKey, number>> = {};
    for (const { key } of WHAT_IF_VALUES) {
        const value = Number(description?.hardware?.[key]);
        if (description?.hardware?.[key] !== undefined && Number.isFinite(value)) {
            own[key] = value;
        }
    }
    return own;
}

const differs = (a: number, b: number) => Math.abs(a - b) > 1e-6 * Math.max(Math.abs(a), Math.abs(b));

/** The values on the board node that are not the board's own; a value the canvas does not set is the board's. */
export function whatIfs(values: Record<string, number> | undefined, own: Partial<Record<WhatIfKey, number>>): WhatIf[] {
    return WHAT_IF_VALUES.flatMap(({ key, label, unit }) => {
        const board = own[key], value = values?.[key];
        return board !== undefined && value !== undefined && differs(value, board) ? [{ key, label, unit, value, board }] : [];
    });
}

/** "L 83.1 µH (the board has 33 µH)", one part per what-if, joined by commas; '' when none. */
export function whatIfSentence(list: WhatIf[]): string {
    return list.map(w => `${w.label} ${eng(w.value, w.unit)} (the board has ${eng(w.board, w.unit)})`).join(', ');
}
