// SPDX-License-Identifier: LGPL-2.1-only
// V12 (frame 25, Q271): the bench's wiring diagram is TWIST's own draw.io drawing (boards/<board>/wiring/), chosen by
// how the canvas wires the board, with OwnStudio's labels filled from the canvas: supply, limit, load. The labels are
// draw.io placeholders whose values sit on the diagram's root cell, so a filled file is still the drawing, and opens
// in draw.io as one. Pure: the backend reads the template and renders it with draw.io's viewer.
import { Canvas, CanvasNode, partDef, wiredTo } from './canvas-model.js';

export type WiringTemplate = 'buck_single_leg' | 'buck_shared_load' | 'buck_independent';
export interface Wiring {
    template: WiringTemplate;
    /** As the panel names it: "buck, single leg". */
    title: string;
    /** The placeholders' values: supply, limit, load (one load), load1 and load2 (a load on each leg). */
    labels: Record<string, string>;
}
export type WiringChoice = { ok: true; wiring: Wiring } | { ok: false; reason: string };

const BOARDS_WITH_DIAGRAMS = ['twist'];
const number = (value: number): string => `${Number(value.toPrecision(4))}`;
const value = (node: CanvasNode, key: string): number | undefined => {
    const v = node.values?.[key] ?? partDef(node.part)?.values.find(x => x.key === key)?.default;
    return typeof v === 'number' ? v : undefined;
};
const ohm = (node: CanvasNode): string => { const v = value(node, 'ohm'); return v === undefined ? partDef(node.part)?.label ?? node.part : `${number(v)} Ω`; };

/** The template the canvas needs, and its labels; or the sentence saying why there is none. */
export function chooseWiring(canvas: Canvas): WiringChoice {
    const board = canvas.nodes.find(n => partDef(n.part)?.kind === 'board');
    if (!board) {
        return { ok: false, reason: 'No wiring diagram: the canvas has no board.' };
    }
    if (!BOARDS_WITH_DIAGRAMS.includes(board.part)) {
        return { ok: false, reason: `No wiring diagram: the ${partDef(board.part)?.label ?? board.part} has no template.` };
    }
    const source = wiredTo(canvas, 'HIGH');
    if (!source || partDef(source.part)?.kind !== 'source') {
        return { ok: false, reason: 'No wiring diagram yet: wire a DC source to HIGH.' };
    }
    const [low1, low2] = (['LOW1', 'LOW2'] as const).map(port => {
        const node = wiredTo(canvas, port);
        return node && partDef(node.part)?.kind === 'load' ? node : undefined;
    });
    if (!low1 && !low2) {
        return { ok: false, reason: 'No wiring diagram yet: wire a load to LOW1 or LOW2.' };
    }
    const volts = value(source, 'voltage'), amps = value(source, 'limit');
    const supply = { supply: volts === undefined ? '?' : `${number(volts)} V`, limit: amps === undefined ? '?' : `${number(amps)} A` };
    if (low1 && low2 && low1.id === low2.id) {
        return { ok: true, wiring: { template: 'buck_shared_load', title: 'buck, two legs sharing a load', labels: { ...supply, load: `${ohm(low1)} on LOW1 and LOW2` } } };
    }
    if (low1 && low2) {
        return { ok: true, wiring: { template: 'buck_independent', title: 'buck, a load on each leg',
            labels: { ...supply, load1: `${ohm(low1)} on LOW1`, load2: `${ohm(low2)} on LOW2` } } };
    }
    const [port, load] = low1 ? ['LOW1', low1] : ['LOW2', low2!];
    return { ok: true, wiring: { template: 'buck_single_leg', title: 'buck, single leg', labels: { ...supply, load: `${ohm(load)} on ${port}` } } };
}

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The template with its root cell's placeholder values set; the drawing itself is untouched. */
export function fillWiring(xml: string, labels: Record<string, string>): string {
    const root = /<object\b([^>]*)\bid="0"([^>]*)>/.exec(xml);
    if (!root) {
        throw new Error('The wiring template has no placeholder values on its root cell (tools/wiring/add_placeholders.py makes them).');
    }
    let attributes = root[1] + 'id="0"' + root[2];
    for (const [key, text] of Object.entries(labels)) {
        const attribute = new RegExp(`\\b${key}="[^"]*"`);
        attributes = attribute.test(attributes) ? attributes.replace(attribute, `${key}="${escape(text)}"`) : `${attributes} ${key}="${escape(text)}"`;
    }
    return xml.slice(0, root.index) + `<object${attributes}>` + xml.slice(root.index + root[0].length);
}

/** The placeholders a template shows, as its labels read them ("%supply%" → supply). */
export function wiringPlaceholders(xml: string): string[] {
    const found = new Set<string>();
    for (const m of xml.matchAll(/<object label="([^"]*)" placeholders="1"/g)) {
        for (const p of m[1].matchAll(/%([a-z0-9]+)%/g)) {
            found.add(p[1]);
        }
    }
    return [...found];
}
