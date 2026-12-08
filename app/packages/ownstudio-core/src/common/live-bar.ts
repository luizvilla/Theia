// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W2 (#88), frames 32-34: the live bar. Its values are the canvas's blue Monitor
// probes (Q288 B): one object, so adding or removing one adds or removes the other, and the
// bar is saved with the canvas, per setup.
import { Canvas, CanvasProbe } from './canvas-model.js';

/** Six values before the bar scrolls (note on Q288, 2026-12-08). */
export const LIVE_BAR_VISIBLE = 6;
/** A number shows its last 10 s (frame 32). */
export const SPARK_SPAN_MS = 10000;

export type LiveShow = 'number' | 'gauge' | 'state' | 'plot';
export const SHOW_LABEL: Record<LiveShow, string> = {
    number: 'number + last 10 s', gauge: 'gauge', state: 'state', plot: 'larger plot',
};

const UNITS: Record<string, string> = { V: 'V', A: 'A', W: 'W', degC: '°C', Hz: 'Hz', s: 's', Ohm: 'Ω' };

/**
 * The name a person reads, as the captures and the frames write it: `Measurements/rV1Low_V`
 * is V_LOW1, `rIHigh_A` is I_HIGH, `rTemp1_degC` is TEMP1, `Converter/Mode` is MODE.
 */
export function liveLabel(path: string): string {
    const name = path.split('/').pop() ?? path;
    const bare = name.replace(/^[rwcse](?=[A-Z])/, '').replace(/_[A-Za-z]+$/, '');
    const sensor = /^([VI])(\d?)(Low|High)$/.exec(bare);
    if (sensor) {
        return `${sensor[1]}_${sensor[3].toUpperCase()}${sensor[2]}`;
    }
    return bare.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
}

/** The unit in the name's suffix (`_V`, `_A`, `_degC`), if any. */
export function liveUnit(path: string): string | undefined {
    const suffix = /_([A-Za-z]+)$/.exec(path.split('/').pop() ?? '');
    return suffix ? UNITS[suffix[1]] : undefined;
}

/** The drag of a hollow tag from the canvas to the live bar: its data is the object's path. */
export const PROBE_MIME = 'application/x-ownstudio-probe';

/**
 * What each Twist port can measure, as ThingSet names it (Core's convention: rVHigh_V, rI1Low_A).
 * board.yaml names the same sensors in devicetree terms (V_HIGH, V1_LOW), not their data objects.
 */
export const PORT_OBJECTS: Record<string, string[]> = {
    HIGH: ['Measurements/rVHigh_V', 'Measurements/rIHigh_A'],
    LOW1: ['Measurements/rV1Low_V', 'Measurements/rI1Low_A'],
    LOW2: ['Measurements/rV2Low_V', 'Measurements/rI2Low_A'],
};

/** A tag beside a port (decision log, note on Q288 during W2): filled when on the live bar, hollow when it can be dragged there. */
export interface PortTag { path: string; label: string; filled: boolean }

export function portTags(canvas: Canvas): Record<string, PortTag[]> {
    return Object.fromEntries(Object.entries(PORT_OBJECTS).map(([port, paths]) =>
        [port, paths.map(path => ({ path, label: liveLabel(path), filled: hasMonitor(canvas, path) }))]));
}

export function monitorProbe(path: string): CanvasProbe {
    const unit = liveUnit(path);
    return { kind: 'monitor', label: liveLabel(path), object: path, ...(unit ? { unit } : {}) };
}

/** The live bar's values, in the canvas's order. */
export function liveBarProbes(canvas: Canvas): CanvasProbe[] {
    return (canvas.probes ?? []).filter(p => p.kind === 'monitor');
}

export function hasMonitor(canvas: Canvas, path: string): boolean {
    return liveBarProbes(canvas).some(p => p.object === path);
}

/** A value added to the bar is a probe on the canvas; adding it twice changes nothing. */
export function addMonitor(canvas: Canvas, path: string): Canvas {
    return hasMonitor(canvas, path) ? canvas : { ...canvas, probes: [...(canvas.probes ?? []), monitorProbe(path)] };
}

/** Removed from the bar or from the canvas: the same probe goes from both. */
export function removeMonitor(canvas: Canvas, path: string): Canvas {
    return { ...canvas, probes: (canvas.probes ?? []).filter(p => !(p.kind === 'monitor' && p.object === path)) };
}

export function setShow(canvas: Canvas, path: string, show: LiveShow): Canvas {
    return { ...canvas, probes: (canvas.probes ?? []).map(p => p.kind === 'monitor' && p.object === path
        ? (show === 'number' ? withoutShow(p) : { ...p, show }) : p) };
}

function withoutShow(p: CanvasProbe): CanvasProbe {
    const { show: _show, ...rest } = p;
    return rest;
}

/** Why a value shows no number: never a frozen one (frame 33). */
export function missingReason(path: string): string {
    const [group] = path.split('/');
    return `${path.split('/').pop()} is not published by this firmware${group && group !== path ? ` (${group})` : ''}.`;
}

export interface TimedValue { t: number; v: number }

/**
 * The polyline of the last `span` ms, right edge at the newest sample, in a width × height box
 * with 1 px of margin; the vertical range is the samples' own, at least 1 % of the value (a flat line sits in the middle).
 */
export function sparkline(samples: readonly TimedValue[], width: number, height: number, span = SPARK_SPAN_MS): string {
    if (samples.length < 2) {
        return '';
    }
    const end = samples[samples.length - 1].t;
    const shown = samples.filter(s => s.t >= end - span);
    if (shown.length < 2) {
        return '';
    }
    const values = shown.map(s => s.v);
    // The vertical range is at least 1 % of the value: a sensor's noise stays a quiet line, a step fills the box.
    const floor = 0.01 * Math.max(...values.map(Math.abs));
    const middle = (Math.min(...values) + Math.max(...values)) / 2;
    const half = Math.max((Math.max(...values) - Math.min(...values)) / 2, floor / 2);
    const low = middle - half;
    const high = middle + half;
    const y = (v: number) => high === low ? height / 2 : 1 + (height - 2) * (1 - (v - low) / (high - low));
    const x = (t: number) => width * (1 - (end - t) / span);
    return shown.map(s => `${x(s.t).toFixed(1)},${y(s.v).toFixed(1)}`).join(' ');
}

/** One row of the CSV the bar records: the time, then each value in the bar's order. */
export function csvHeader(probes: readonly CanvasProbe[]): string {
    return ['time_s', ...probes.map(p => p.unit ? `${p.label}_${p.unit === '°C' ? 'degC' : p.unit}` : p.label)].join(',');
}

export function csvRow(t: number, probes: readonly CanvasProbe[], values: ReadonlyMap<string, unknown>): string {
    return [t.toFixed(3), ...probes.map(p => {
        const v = values.get(p.object);
        return typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
    })].join(',');
}
