// SPDX-License-Identifier: LGPL-2.1-only
// W14 (#103, ADR 0037, frame 43): names across panels, checked against the code reading. The code is the source: a
// name that leaves it is "no longer in the code" (struck through, never dropped); a name in the code that the board
// does not send yet is "not on the board yet" while the firmware is older than the code; otherwise "not published".
import { CodeReading } from './code-reading.js';
import { CanvasProbe } from './canvas-model.js';
import { liveLabel } from './live-bar.js';

export type NameKind = 'column' | 'channel' | 'object';

/** The names the code declares, by kind: printed columns as `Serial/<column>`, scope channels by name, and the data
 *  objects' paths when `data_objects.yaml` was read (otherwise the code says nothing about them: undefined). */
export interface CodeNames { columns: Set<string>; channels: Set<string>; objects?: Set<string>; }

export function codeNames(reading: CodeReading | undefined): CodeNames {
    return {
        columns: new Set((reading?.serial.layouts ?? []).flat().map(c => `Serial/${c}`)),
        channels: new Set(reading?.scope?.channels.map(c => c.name) ?? []),
        objects: reading?.from.includes('data_objects.yaml') ? new Set(reading.dataObjects) : undefined,
    };
}

/** Whether the code still declares a live value's path (a probe's object). Paths the code says nothing about count. */
export function inCode(path: string, names: CodeNames): boolean {
    if (path.startsWith('Serial/')) {
        return names.columns.has(path);
    }
    return names.objects === undefined || names.objects.has(path);
}

export type NameState = 'shown' | 'gone' | 'not-flashed' | 'not-published';

/** A live value's state. `received`: the board sends it; `flashed`: the board runs the setup's current sources. */
export function nameState(path: string, names: CodeNames, received: boolean, flashed: boolean): NameState {
    if (!inCode(path, names)) {
        return 'gone';
    }
    if (received) {
        return 'shown';
    }
    // "Not on the board yet" only for a name the code declares: when the code says nothing about it (ThingSet without
    // data_objects.yaml), a build would not be known to bring it.
    const declared = path.startsWith('Serial/') ? names.columns.has(path) : !!names.objects?.has(path);
    return flashed || !declared ? 'not-published' : 'not-flashed';
}

/** The three states worded apart (ADR 0037). */
export function stateSentence(state: NameState, name: string): string {
    switch (state) {
        case 'gone': return `${name} is no longer in the code.`;
        case 'not-flashed': return `${name} is not on the board yet: build and flash.`;
        case 'not-published': return `${name} is not published by this firmware.`;
        default: return '';
    }
}
export const STATE_SHORT: Record<NameState, string> = {
    'shown': '', 'gone': 'no longer in the code', 'not-flashed': 'not on the board yet', 'not-published': 'not published',
};

export interface Rename { kind: NameKind; from: string; to: string; }
export interface NameChanges { renames: Rename[]; gone: { kind: NameKind; name: string }[]; added: { kind: NameKind; name: string }[]; }

/**
 * What one save changed in the names. When a kind loses names and gains as many, they are offered as renames, in their
 * order in the code (the person says yes or no: nothing renames itself); otherwise they are only gone and new.
 */
export function nameChanges(before: CodeReading | undefined, after: CodeReading | undefined): NameChanges {
    const out: NameChanges = { renames: [], gone: [], added: [] };
    if (!before || !after) {
        return out;
    }
    const ordered = (reading: CodeReading): Record<NameKind, string[]> => ({
        column: [...new Set(reading.serial.layouts.flat())],
        channel: reading.scope?.channels.map(c => c.name) ?? [],
        object: reading.from.includes('data_objects.yaml') ? reading.dataObjects : [],
    });
    const was = ordered(before), now = ordered(after);
    for (const kind of ['column', 'channel', 'object'] as NameKind[]) {
        if (kind === 'object' && !(before.from.includes('data_objects.yaml') && after.from.includes('data_objects.yaml'))) {
            continue;
        }
        const gone = was[kind].filter(n => !now[kind].includes(n));
        const added = now[kind].filter(n => !was[kind].includes(n));
        if (gone.length && gone.length === added.length) {
            gone.forEach((from, i) => out.renames.push({ kind, from, to: added[i] }));
        } else {
            out.gone.push(...gone.map(name => ({ kind, name })));
            out.added.push(...added.map(name => ({ kind, name })));
        }
    }
    return out;
}

/** The live path a rename moves (a printed column is `Serial/<column>`; a channel has no live path). */
export function renamedPath(rename: Rename): { from: string; to: string } | undefined {
    if (rename.kind === 'column') {
        return { from: `Serial/${rename.from}`, to: `Serial/${rename.to}` };
    }
    return rename.kind === 'object' ? { from: rename.from, to: rename.to } : undefined;
}

const KIND_WORD: Record<NameKind, string> = { column: 'printed column', channel: 'scope channel', object: 'data object' };

/** The notice's sentence (frame 43): "main.cpp saved: duty_cycle gone, duty new (scope channel). Was it renamed?" */
export function renameQuestion(renames: Rename[]): string {
    const parts = renames.map(r => `${r.from} gone, ${r.to} new (${KIND_WORD[r.kind]})`);
    return `main.cpp saved: ${parts.join('; ')}. ${renames.length > 1 ? 'Were they renamed?' : 'Was it renamed?'}`;
}

/** The probes (the live bar's and the canvas's) with renamed paths moved; a label that was the old name's follows it. */
export function renameProbes(probes: readonly CanvasProbe[], paths: { from: string; to: string }[]): CanvasProbe[] {
    return probes.map(p => {
        const moved = paths.find(r => r.from === p.object);
        if (!moved) {
            return p;
        }
        return { ...p, object: moved.to, label: p.label === liveLabel(moved.from) ? liveLabel(moved.to) : p.label };
    });
}

/**
 * A sequence file (Blockly JSON) with renamed signals moved: monitor, capture and check blocks name live values by their
 * label (`signals`, `signal`, and the {m:…} {c:…} chips of their sentence). Undefined when nothing changed.
 */
export function renameInSequence(text: string, paths: { from: string; to: string }[]): string | undefined {
    const labels = paths.map(r => ({ from: liveLabel(r.from), to: liveLabel(r.to) })).filter(r => r.from !== r.to);
    if (!labels.length) {
        return undefined;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let data: any;
    try {
        data = JSON.parse(text);
    } catch {
        return undefined;
    }
    let changed = false;
    const word = (value: string) => value.split(/\s+/).map(w => labels.find(l => l.from === w)?.to ?? w).join(' ');
    const chips = (value: string) => value.replace(/\{([mc]):([^}]*)\}/g, (all, k: string, inner: string) => {
        const moved = labels.find(l => l.from === inner)?.to;
        return moved ? `{${k}:${moved}}` : all;
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const visit = (node: any): void => {
        if (Array.isArray(node)) {
            node.forEach(visit);
            return;
        }
        if (!node || typeof node !== 'object') {
            return;
        }
        const state = node.extraState;
        if (state && typeof state === 'object') {
            for (const key of ['signals', 'signal']) {
                const value = state.fields?.[key];
                if (typeof value === 'string' && word(value) !== value) {
                    state.fields[key] = word(value);
                    changed = true;
                }
            }
            if (typeof state.text === 'string' && chips(state.text) !== state.text) {
                state.text = chips(state.text);
                changed = true;
            }
        }
        Object.values(node).forEach(visit);
    };
    visit(data);
    return changed ? JSON.stringify(data, undefined, 1) + '\n' : undefined;
}
