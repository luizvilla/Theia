// SPDX-License-Identifier: LGPL-2.1-only
/**
 * Which file changes make the board model read the setup's build identity again.
 *
 * W14: a change in the setup's own `src/` changes the sources, so the board runs older code ("not on the board yet").
 * Only the setup's `src/` counts: PlatformIO's folders (`.pio/build/<env>/src/`, `.pio/libdeps/…/src/`) also hold a
 * `src/`, and the builds, the code index and the control check write there after every restore, which made each
 * timeline move read the identity again (the timeline's p95 went from 0.8 s to 1.7–5 s).
 */
export function identityFile(file: string, root: string | undefined): boolean {
    if (/\/(firmware|bin)\/|data_objects\.yaml$/.test(file)) {
        return true;
    }
    return !!root && file.startsWith(`${root.replace(/\/$/, '')}/src/`);
}
