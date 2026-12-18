// SPDX-License-Identifier: LGPL-2.1-only
// T3 (ADR 0034, frames T-1, T-2): the critical task's load, live from the firmware's built-in Load group.

/** The firmware's Load group as the bridge reads it (one read every 2 s: the times are since the last read). */
export interface LoadState {
    max_us: number;
    mean_us: number;
    lost: number;
    gap_us: number;
}

export const BUDGET_SHARE = 0.8;    // ADR 0034: the Timing check's budget, 80 % of the control period
export const NEAR_SHARE = 0.6;      // amber from 60 % of the period

export type GaugeLevel = 'ok' | 'near' | 'over' | 'none';

export interface Gauge {
    level: GaugeLevel;
    /** The worst run as a share of the control period, in %; undefined without data. */
    percent?: number;
    /** The status bar's words: never colour alone (frame T-2). */
    text: string;
    /** The badge on the Controller in the inside view. */
    badge: string;
    /** The four live numbers and one action, in the hover. */
    hover: string;
}

const us = (v: number): string => `${v.toFixed(1)} µs`;

/**
 * The gauge for `load` against the control period the code states. Green under 60 %, amber up to the 80 % budget,
 * red over it with a ▲; grey "no data" when the firmware does not publish Load, or the code states no period.
 */
export function loadGauge(load: LoadState | null | undefined, periodUs: number | undefined, linked: boolean): Gauge {
    if (!linked) {
        return { level: 'none', text: 'load · no data', badge: '', hover: 'No board linked.' };
    }
    if (!load) {
        return { level: 'none', text: 'load · no data', badge: 'load · no data',
            hover: 'This firmware publishes no load (it needs Core\'s timing module).' };
    }
    if (!periodUs) {
        return { level: 'none', text: `load ${us(load.max_us)}`, badge: `load ${us(load.max_us)}`,
            hover: `Worst ${us(load.max_us)} · mean ${us(load.mean_us)}\nNo control period in the code: no budget.` };
    }
    const budget = periodUs * BUDGET_SHARE;
    const percent = Math.round(load.max_us / periodUs * 100);
    const level: GaugeLevel = load.max_us > budget ? 'over' : load.max_us >= periodUs * NEAR_SHARE ? 'near' : 'ok';
    // Luiz, 2026-12-18: short words; a triangle keeps a cue that is not colour alone (△ near, ▲ over).
    const mark = level === 'over' ? '▲ ' : level === 'near' ? '△ ' : '';
    const text = `${mark}load ${percent} %`;
    const budgetLine = level === 'over' ? `Budget ${budget.toFixed(0)} µs: ${us(load.max_us - budget)} over`
        : `Budget ${budget.toFixed(0)} µs: ${us(budget - load.max_us)} left`;
    const hover = [`Worst ${us(load.max_us)} · mean ${us(load.mean_us)}`, budgetLine, `Lost ${load.lost} · gap ${us(load.gap_us)}`,
        'Click: Timing check'].join('\n');
    return { level, percent, text, badge: text, hover };
}

export const GAUGE_COLOUR: Record<GaugeLevel, string> = { ok: '#5cc489', near: '#e0a526', over: '#ef6b5b', none: '#5d6e69' };
