// SPDX-License-Identifier: LGPL-2.1-only
import { strict as assert } from 'assert';
import { test } from 'node:test';
import { clearState, faultSentence, latched, measurementHover, readFault, tripLabel } from './safety-fault.js';

// Core's own sentences (safety_supervision.c, safety_clear_text.c, Core-staging#190)
const TRIP = 'hardware trip: I1_LOW high limit (COMP3->FLT1); clear: PWM off, clearFault()';
const REPEAT = 'hardware trip: I1_LOW high limit (COMP3->FLT1); repeat fault after a clear: reboot required';

test('W16: reads no fault, and a firmware without the group, as nothing latched', () => {
    assert.equal(latched({ fault: 'no fault', reboot: false }), false);
    assert.equal(readFault(null), undefined);
    assert.equal(readFault(undefined), undefined);
});

test('W16: names the measurement in the Lab\'s words and drops Core\'s hint', () => {
    assert.deepEqual(readFault({ fault: TRIP, reboot: false }), {
        words: 'hardware trip: I1_LOW high limit (COMP3->FLT1)', measurements: ['I_LOW1'], reboot: false,
    });
    assert.equal(tripLabel(TRIP), 'I_LOW1 trip');
    assert.equal(tripLabel('software trip: V2_LOW 31.2 above high limit; clear: PWM off, clearFault()'), 'V_LOW2 trip');
    assert.equal(tripLabel('watchdog: the control task stopped; clear: clearFault()'), 'safety trip');
    assert.deepEqual(readFault({ fault: 'hardware trip: I1_LOW high limit (COMP3->FLT1), I_HIGH high limit (COMP5->FLT3); clear: PWM off, clearFault()', reboot: false })!.measurements,
        ['I_LOW1', 'I_HIGH']);
});

test('W16: says how to clear it: Clear, or a reboot', () => {
    assert.equal(faultSentence(readFault({ fault: TRIP, reboot: false })!),
        'I_LOW1 trip: hardware trip: I1_LOW high limit (COMP3->FLT1). Open Safety and press Clear.');
    assert.match(faultSentence(readFault({ fault: REPEAT, reboot: true })!), /Only a reboot clears it: unplug and replug the board\.$/);
    assert.equal(readFault({ fault: 'self-test failed: RAM; clear: reboot', reboot: false })!.reboot, true);
});

test('W16: turns Clear\'s answer into frame 59\'s states', () => {
    const none = { fault: 'no fault', reboot: false };
    assert.equal(clearState({ code: 0, result: 'cleared', safety: none }), 'cleared');
    assert.equal(clearState({ code: -1, result: 'refused: the cause is still there (…)', safety: { fault: TRIP, reboot: false } }), 'refused');
    assert.equal(clearState({ code: -2, result: 'refused until a reboot (…)', safety: { fault: REPEAT, reboot: true } }), 'reboot');
});

test('W16: keeps the limits and the state on hover', () => {
    assert.equal(measurementHover('I_LOW1', '±7 A', 'ok'), 'I_LOW1 · limit ±7 A');
    assert.equal(measurementHover('I_LOW1', '±7 A', 'tripped', 'hardware trip: I1_LOW high limit'), 'I_LOW1 · limit ±7 A · tripped\nhardware trip: I1_LOW high limit');
    assert.equal(measurementHover('I_LOW1', undefined, 'reboot'), 'I_LOW1 · unplug and replug the board');
});
