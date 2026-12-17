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
        return { level: 'none', text: 'load · no data', badge: '', hover: 'No board is linked: the load comes from the board, over ThingSet.' };
    }
    if (!load) {
        return { level: 'none', text: 'load · no data', badge: 'load · no data',
            hover: 'This firmware does not publish its load. A firmware built with a Core that has the Load group (OwnTech Core with the timing module) does.' };
    }
    if (!periodUs) {
        return { level: 'none', text: `load ${us(load.max_us)}`, badge: `load ${us(load.max_us)}`,
            hover: `Worst tick ${us(load.max_us)}, mean ${us(load.mean_us)}. The code states no control period (task.createCritical), so there is no budget.` };
    }
    const budget = periodUs * BUDGET_SHARE;
    const percent = Math.round(load.max_us / periodUs * 100);
    const level: GaugeLevel = load.max_us > budget ? 'over' : load.max_us >= periodUs * NEAR_SHARE ? 'near' : 'ok';
    const text = level === 'over' ? `▲ load ${percent} % · over budget` : level === 'near' ? `load ${percent} % · near budget` : `load ${percent} %`;
    const verdict = level === 'over' ? `Over the ${budget.toFixed(0)} µs budget by ${us(load.max_us - budget)}. What takes the time? Run a Timing check.`
        : `Within the ${budget.toFixed(0)} µs budget (80 % of the ${periodUs} µs period).`;
    const hover = ['Critical task load', `Worst tick: ${us(load.max_us)}${level === 'over' ? ' ▲' : ''}`, `Mean: ${us(load.mean_us)}`,
        `Lost periods: ${load.lost}`, `Longest gap: ${us(load.gap_us)}`, verdict].join('\n');
    return { level, percent, text, badge: level === 'over' ? `▲ load ${percent} %` : `load ${percent} %`, hover };
}

export const GAUGE_COLOUR: Record<GaugeLevel, string> = { ok: '#5cc489', near: '#e0a526', over: '#ef6b5b', none: '#5d6e69' };
