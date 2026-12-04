// SPDX-License-Identifier: LGPL-2.1-only
// V9 (Q255, frame 24): what the simulator cannot model is refused with one sentence naming its line, before a run.
// The simulator itself refuses with the same sentence (app/python/ownstudio_lab/setup_code.py settings_from, and
// the Harness for a loaded leg setup_routine() does not set up): this is its mirror, so the Lab greys the button
// at once instead of after the run starts. v9-test.mjs checks both give the same sentence on the same main.cpp.
import type { LegName, Origin, SetupReading } from './setup-reading.js';

const SIMULATED = 'Buck, one leg or both, is.';
const LEGS: LegName[] = ['LEG1', 'LEG2'];
const WHAT = { period: 'control period', frequency: 'switching frequency', deadTime: 'dead time', phaseShift: 'phase shift' } as const;

export interface SimulationRefusal {
    /** On the button: "Run on the simulator · boost is not simulated yet". */
    short: string;
    /** The sentence, naming its line. */
    sentence: string;
    /** V10: the Simulation checklist line it turns red: a setting the simulator cannot take, or what it does not model. */
    kind: 'settings' | 'coverage';
}

const line = (o: Origin): string => o.from === 'default' ? 'main.cpp' : `main.cpp:${o.line}`;

/**
 * Why the simulator refuses this setup, or undefined when it simulates it.
 * @param reading  setup_routine() of main.cpp, as the canvas reads it
 * @param loaded   the board's LOW ports with a load wired on the canvas ("LOW1", "LOW2")
 */
export function simulationRefusal(reading: SetupReading, loaded: readonly string[] = []): SimulationRefusal | undefined {
    if (!reading.found) {
        return { kind: 'coverage', short: 'a custom setup is not simulated yet', sentence: `main.cpp has no setup_routine(): a custom setup is not simulated yet. ${SIMULATED}` };
    }
    for (const key of ['period', 'frequency'] as const) {
        const o = reading[key].origin;
        if (o.from === 'computed') {
            return { kind: 'settings', short: `the ${WHAT[key]} is calculated`, sentence: `${line(o)} calculates the ${WHAT[key]} (${o.expr}): not simulated yet; write it as a number to simulate.` };
        }
    }
    if (reading.period.origin.from === 'default' || reading.period.value === undefined) {
        return { kind: 'settings', short: 'no control task', sentence: 'setup_routine() starts no control task (task.createCritical): nothing runs the control to simulate.' };
    }
    const buck: LegName[] = [];
    for (const leg of LEGS) {
        const r = reading.legs[leg];
        if (r.mode.origin.from === 'computed') {
            return { kind: 'coverage', short: `${leg}'s mode is decided in code`, sentence: `${line(r.mode.origin)} decides ${leg}'s mode in code (${r.mode.origin.expr}): not simulated yet. ${SIMULATED}` };
        }
        if (r.mode.value === 'boost') {
            return { kind: 'coverage', short: 'boost is not simulated yet', sentence: `${line(r.mode.origin)} sets boost: not simulated yet. ${SIMULATED}` };
        }
        if (r.control.value === 'current') {
            return { kind: 'coverage', short: 'current mode is not simulated yet', sentence: `${line(r.control.origin)} sets current mode: not simulated yet. ${SIMULATED}` };
        }
        if (r.mode.value === 'buck') {
            buck.push(leg);
        }
        for (const key of ['deadTime', 'phaseShift'] as const) {
            const o = r[key].origin;
            if (o.from === 'computed') {
                return { kind: 'settings', short: `${leg}'s ${WHAT[key]} is calculated`, sentence: `${line(o)} calculates ${leg}'s ${WHAT[key]} (${o.expr}): not simulated yet; write it as a number to simulate.` };
            }
        }
    }
    for (const port of [...loaded].sort()) {
        const leg = `LEG${port.slice(3)}` as LegName;
        if (LEGS.includes(leg) && !buck.includes(leg)) {
            return { kind: 'coverage', short: `${leg} is not set up`, sentence: `The load on ${port} is on ${leg}, which setup_routine() does not set up in buck: set it up in the Driver, or move the load.` };
        }
    }
    return undefined;
}
