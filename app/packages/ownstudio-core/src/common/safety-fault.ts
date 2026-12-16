// SPDX-License-Identifier: LGPL-2.1-only
// W16 (#118, frames 58-60): Core's latched safety fault, as its ThingSet group Safety publishes it (Core-staging#190):
// rFault, the console's sentence ("hardware trip: I1_LOW high limit (COMP3->FLT1); clear: PWM off, clearFault()"),
// and rClearRefusedUntilReboot. Pure, so the checklist, the gallery, the live bar and the canvas read it alike.

/** What the bridge reads of Core's Safety group; null on the link when the firmware has none (a Core before it). */
export interface SafetyState { fault: string; reboot: boolean; }

/** What the bridge answers to Clear: clearFault()'s code (0, -1 refused, -2 reboot only) and Core's words. */
export interface SafetyClearAnswer { code: number; result: string; safety: SafetyState; }

/** The six measurements of a Twist, as the Lab names them (frame 58's gallery, in its order). */
export const SAFETY_MEASUREMENTS = ['V_HIGH', 'V_LOW1', 'V_LOW2', 'I_HIGH', 'I_LOW1', 'I_LOW2'] as const;
export type SafetyMeasurement = typeof SAFETY_MEASUREMENTS[number];

/** Core's sensor names (sensors.dtsi) to the Lab's. */
const CORE_NAMES: Record<string, SafetyMeasurement> = {
    V_HIGH: 'V_HIGH', V1_LOW: 'V_LOW1', V2_LOW: 'V_LOW2', I_HIGH: 'I_HIGH', I1_LOW: 'I_LOW1', I2_LOW: 'I_LOW2',
};

/** The board port each measurement is on: its link on the canvas goes red. */
export const MEASUREMENT_PORT: Record<SafetyMeasurement, 'HIGH' | 'LOW1' | 'LOW2'> = {
    V_HIGH: 'HIGH', I_HIGH: 'HIGH', V_LOW1: 'LOW1', I_LOW1: 'LOW1', V_LOW2: 'LOW2', I_LOW2: 'LOW2',
};

export interface Fault {
    /** Core's words without its hint on how to clear ("hardware trip: I1_LOW high limit (COMP3->FLT1)"). */
    words: string;
    /** The measurements it names, in the Lab's names; none for a watchdog or a self-test. */
    measurements: SafetyMeasurement[];
    /** Only a reboot clears it (a repeat fault, or a self-test). */
    reboot: boolean;
}

export function latched(safety: SafetyState | null | undefined): boolean {
    return !!safety && !!safety.fault && safety.fault !== 'no fault';
}

/** The fault Core latched, or undefined when none is (or the firmware does not say). */
export function readFault(safety: SafetyState | null | undefined): Fault | undefined {
    if (!latched(safety)) {
        return undefined;
    }
    const text = safety!.fault;
    const cut = text.search(/; (clear|repeat fault)/);
    const words = cut >= 0 ? text.slice(0, cut) : text;
    const measurements: SafetyMeasurement[] = [];
    for (const match of words.matchAll(/\b(V_HIGH|I_HIGH|V[12]_LOW|I[12]_LOW)\b/g)) {
        const name = CORE_NAMES[match[1]];
        if (!measurements.includes(name)) {
            measurements.push(name);
        }
    }
    return { words, measurements, reboot: safety!.reboot || /clear: reboot|reboot required/.test(text) };
}

/** Frame 60: a run's result, "I_LOW1 trip" (or "safety trip" when Core names no measurement). */
export function tripLabel(fault: Fault | string): string {
    const read = typeof fault === 'string' ? readFault({ fault, reboot: false }) : fault;
    return read?.measurements.length ? `${read.measurements.join(', ')} trip` : 'safety trip';
}

/** The Safety button's item in the Experiment checklist, while a fault is latched. */
export function faultSentence(fault: Fault): string {
    return fault.reboot
        ? `${tripLabel(fault)}: ${fault.words}. Only a reboot clears it: unplug and replug the board.`
        : `${tripLabel(fault)}: ${fault.words}. Open Safety and press Clear.`;
}

/** Frame 59's states of a measurement's button. */
export type ClearState = 'tripped' | 'clearing' | 'cleared' | 'refused' | 'reboot';

/** What Clear's answer makes of the tripped buttons: cleared, refused (Try again), or reboot (no button). */
export function clearState(answer: SafetyClearAnswer): ClearState {
    if (answer.code === 0 && !latched(answer.safety)) {
        return 'cleared';
    }
    return answer.code === -2 || answer.safety.reboot ? 'reboot' : 'refused';
}

/** A measurement's hover in the gallery (frame 58): its limit, and what happened to it. */
export function measurementHover(name: SafetyMeasurement, limit: string | undefined, state: ClearState | 'ok', said?: string): string {
    const head = `${name}${limit ? ` · limit ${limit}` : ''}`;
    switch (state) {
        case 'ok': return head;
        case 'tripped': return `${head} · tripped${said ? `\n${said}` : ''}`;
        case 'clearing': return `${head} · PWM off, clearing…`;
        case 'cleared': return `${head} · cleared`;
        case 'refused': return `${head} · still tripped${said ? `\n${said}` : ''}`;
        case 'reboot': return `${head} · unplug and replug the board${said ? `\n${said}` : ''}`;
    }
}
