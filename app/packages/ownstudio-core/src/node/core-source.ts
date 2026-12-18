// SPDX-License-Identifier: LGPL-2.1-only

/**
 * Windows rush, the trial's pin (windows/timing): new setups start from luizvilla/Core at timing/t1 (T1: the Load
 * group, the OWN_TIMING probes, the TIMING env), so the Timing check runs on them. Undo when T1 is in OwnTech's
 * Core: CORE_UPSTREAM back to https://github.com/owntech-foundation/Core.git and no CORE_REF.
 */
export const CORE_UPSTREAM = 'https://github.com/luizvilla/Core.git';
/** Windows rush, the trial's pin: the branch of CORE_UPSTREAM a new setup checks out (undo with CORE_UPSTREAM). */
export const CORE_REF = 'timing/t1';

/**
 * What the Core mirror follows and the branch a new setup starts from. OWNSTUDIO_CORE_UPSTREAM replaces the
 * upstream, and then the setup starts from that upstream's default branch.
 */
export function coreSource(env: NodeJS.ProcessEnv = process.env): { upstream: string; ref?: string } {
    return env.OWNSTUDIO_CORE_UPSTREAM ? { upstream: env.OWNSTUDIO_CORE_UPSTREAM } : { upstream: CORE_UPSTREAM, ref: CORE_REF };
}
