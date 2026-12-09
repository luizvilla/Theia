// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W5 (#91): the canvas's instruments, by the names a sequence's instrument block shows,
// and their drivers. The parts are ownstudio_lab/instrument_parts.json's (instruments.spec.ts
// checks the two agree); the names follow ownstudio_lab/instruments.py's canvas_instruments.
import { Canvas, partDef } from './canvas-model.js';

export interface InstrumentPart {
    label: string;
    settings: Record<string, string>;      // what a sequence sets, with its unit
    reads: Record<string, string>;         // what its driver reads
    asked?: string[];                      // settings a driver never sets (Q220: a source's limit)
}

export const INSTRUMENT_PARTS: Record<string, InstrumentPart> = {
    'dc-source': { label: 'DC source', settings: { voltage: 'V', limit: 'A' }, asked: ['limit'], reads: { voltage: 'V', current: 'A' } },
    'electronic-load': { label: 'Electronic load', settings: { current: 'A' }, reads: { voltage: 'V', current: 'A' } },
    'multimeter': { label: 'Multimeter', settings: {}, reads: { voltage: 'V', current: 'A' } },
};

/** A node's driver (setup.yaml, `driver:` on the node). Without one the person is asked. */
export interface InstrumentDriver { kind: 'none' | 'scpi' | 'python'; address?: string; file?: string }

export interface Instrument {
    node: string;
    part: string;
    port?: string;                          // the board port it is wired to
    settings: Record<string, string>;
    asked: string[];
    driver?: InstrumentDriver;
}

/** The canvas's instruments by name: "<label> on <port>" when wired to the board, numbered when two read the same. */
export function canvasInstruments(canvas: Canvas | undefined): Record<string, Instrument> {
    const nodes = canvas?.nodes ?? [];
    const boards = new Set(nodes.filter(n => partDef(n.part)?.kind === 'board').map(n => n.id));
    const parts = new Set(nodes.map(n => n.id));
    const ports = new Map<string, string>();
    for (const wire of canvas?.wires ?? []) {
        for (const [mine, other] of [[wire.from, wire.to], [wire.to, wire.from]]) {
            if (parts.has(mine.node) && boards.has(other.node) && !ports.has(mine.node)) {
                ports.set(mine.node, other.port);
            }
        }
    }
    const named: Record<string, Instrument> = {};
    const seen = new Map<string, number>();
    for (const node of nodes) {
        const part = INSTRUMENT_PARTS[node.part];
        if (!part) {
            continue;
        }
        const port = ports.get(node.id);
        const base = part.label + (port ? ` on ${port}` : '');
        const count = (seen.get(base) ?? 0) + 1;
        seen.set(base, count);
        named[count === 1 ? base : `${base} ${count}`] = {
            node: node.id, part: node.part, port, settings: part.settings, asked: part.asked ?? [],
            driver: node.driver,
        };
    }
    return named;
}

/** What the instrument block says beside its sentence (frame 27): who sets the value on the board. */
export function driverNote(instrument: Instrument | undefined, setting: string | undefined): string {
    const driver = instrument?.driver;
    if (!instrument) {
        return '';
    }
    if (setting && instrument.asked.includes(setting)) {
        return 'the person is asked: a driver never sets a limit';
    }
    if (!driver || driver.kind === 'none') {
        return 'driver: none, so the person is asked';
    }
    return driver.kind === 'scpi' ? `driver: SCPI ${driver.address ?? ''}`.trim() : `driver: ${driver.file ?? 'Python'}`;
}

export const DRIVER_CHOICES = ['none', 'SCPI', 'Python file'] as const;
export const driverLabel = (driver: InstrumentDriver | undefined): string =>
    driver?.kind === 'scpi' ? 'SCPI' : driver?.kind === 'python' ? 'Python file' : 'none';
export const driverKind = (label: string): InstrumentDriver['kind'] =>
    label === 'SCPI' ? 'scpi' : label === 'Python file' ? 'python' : 'none';

/**
 * How an address is reached (ownstudio_lab/instruments.py's open_link), or why it is not an address:
 * "192.168.1.40:5025" is the network, "/dev/ttyUSB0@9600" or "COM3" a serial port.
 */
export function addressLink(address: string): { ok: true; link: string } | { ok: false; reason: string } {
    const text = address.trim();
    if (!text) {
        return { ok: false, reason: 'Type the instrument\'s address: host:port (192.168.1.40:5025) or a serial port (/dev/ttyUSB0@9600).' };
    }
    const serial = /^(\/dev\/[^\s@]+|COM\d+)(?:@(\d+))?$/.exec(text);
    if (serial) {
        return { ok: true, link: `serial port ${serial[1]}, ${serial[2] ?? '9600'} baud` };
    }
    const network = /^\[?([\w.\-:]+?)\]?(?::(\d+))?$/.exec(text);
    if (network) {
        return { ok: true, link: `network, ${network[1]} port ${network[2] ?? '5025'}` };
    }
    return { ok: false, reason: `${text} is not an address: type host:port (192.168.1.40:5025) or a serial port (/dev/ttyUSB0@9600).` };
}
