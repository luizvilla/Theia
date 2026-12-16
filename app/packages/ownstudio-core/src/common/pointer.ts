// SPDX-License-Identifier: LGPL-2.1-only
// K3 (#135, Q363, frame 73): the parts of the window an agent may point at, by name, from a fixed list of kinds:
// each panel, the timeline, the two Run buttons, the Lab's checklist lines and the canvas's blocks.
import { BOTTOM_SLOTS, RIGHT_SLOTS, WORKBENCH_SLOTS } from './window-layout.js';

export type PointerTarget =
    | { name: string; kind: 'workbench'; id: string; widgetId: string }
    | { name: string; kind: 'panel'; widgetId: string }
    | { name: string; kind: 'timeline' }
    | { name: string; kind: 'run'; list: 'experiment' | 'simulation' }
    | { name: string; kind: 'check'; list: 'experiment' | 'simulation'; id: string }
    | { name: string; kind: 'block'; id: string };

export interface PointerParts {
    /** The Experiment checklist's lines, as the Lab shows them. */
    checks: { id: string; label: string }[];
    /** The Simulation checklist's lines. */
    simulation: { id: string; label: string }[];
    /** The canvas's blocks, in canvas order. */
    blocks: { id: string; label: string }[];
}

/** Every name an agent may point at now. Simulation lines are "Simulation <line>"; a second block of a kind is "<label> 2". */
export function pointerTargets(parts: PointerParts): PointerTarget[] {
    const out: PointerTarget[] = [
        ...WORKBENCH_SLOTS.map(s => ({ name: s.label, kind: 'workbench' as const, id: s.id, widgetId: s.widgetId })),
        ...[...RIGHT_SLOTS, ...BOTTOM_SLOTS].map(s => ({ name: s.label, kind: 'panel' as const, widgetId: s.widgetId })),
        { name: 'Timeline', kind: 'timeline' },
        { name: 'Run on the board', kind: 'run', list: 'experiment' },
        { name: 'Run on the simulator', kind: 'run', list: 'simulation' },
        ...parts.checks.map(c => ({ name: c.label, kind: 'check' as const, list: 'experiment' as const, id: c.id })),
        ...parts.simulation.map(c => ({ name: `Simulation ${c.label}`, kind: 'check' as const, list: 'simulation' as const, id: c.id })),
    ];
    const seen = new Map<string, number>();
    for (const block of parts.blocks) {
        const n = (seen.get(block.label) ?? 0) + 1;
        seen.set(block.label, n);
        out.push({ name: n === 1 ? block.label : `${block.label} ${n}`, kind: 'block', id: block.id });
    }
    // A name taken twice (a block called "Lab") points at the first: panels before lines before blocks.
    return out.filter((t, i) => out.findIndex(o => key(o.name) === key(t.name)) === i);
}

const key = (name: string) => name.trim().toLowerCase().replace(/[.:!?]+$/, '').replace(/\s+/g, ' ');

/** The target an agent named: any case, trailing punctuation ignored; "Run" is the board's Run. */
export function findTarget(targets: PointerTarget[], name: string): PointerTarget | undefined {
    const wanted = key(name) === 'run' ? 'run on the board' : key(name);
    return targets.find(t => key(t.name) === wanted);
}

/** The answer to a name that is not in the window: the names that are. */
export function unknownName(targets: PointerTarget[], name: string): string {
    return `No "${name}" in the window. Names: ${targets.map(t => t.name).join(', ')}.`;
}

export interface Box { left: number; top: number; width: number; height: number }

/** Where the bubble goes: right of the part, else left, else below, else above; always inside the window. */
export function bubbleAt(part: Box, bubble: { width: number; height: number }, view: { width: number; height: number }, gap = 10): { left: number; top: number } {
    const clampTop = (top: number) => Math.max(4, Math.min(top, view.height - bubble.height - 4));
    const clampLeft = (left: number) => Math.max(4, Math.min(left, view.width - bubble.width - 4));
    if (part.left + part.width + gap + bubble.width <= view.width - 4) {
        return { left: part.left + part.width + gap, top: clampTop(part.top) };
    }
    if (part.left - gap - bubble.width >= 4) {
        return { left: part.left - gap - bubble.width, top: clampTop(part.top) };
    }
    if (part.top + part.height + gap + bubble.height <= view.height - 4) {
        return { left: clampLeft(part.left), top: part.top + part.height + gap };
    }
    return { left: clampLeft(part.left), top: clampTop(part.top - gap - bubble.height) };
}
