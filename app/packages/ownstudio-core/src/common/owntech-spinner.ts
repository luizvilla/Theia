// SPDX-License-Identifier: LGPL-2.1-only
// W17 (#121): the OwnTech logomark that OwnStudio shows while it waits, in place of a turning arc.
//
// The logo stands still. Each of its four arms (a V) is cut along the elbow's mitre, from the inner
// corner to the middle of the outer side, into two rays. The whole logo is drawn dim underneath in one
// piece; the eight rays light over it one after the other, clockwise (style/spinner.css).
// The shapes are branding/logos/logomark.svg's, filled with currentColor so they follow the theme.

/** The logomark's four arms, as in branding/logos/logomark.svg. */
export const LOGOMARK_ARMS = [
    '1052.2 728.5 1286 613.3 1218.1 475.5 925.6 619.6 1042.4 274.2 896.8 224.9 741.1 686.2',
    '476 763.4 214 890.4 281 1028.6 556.7 895 445.6 1223.7 591.2 1272.9 750.5 800.9',
    '722.5 997.9 865.6 1282.1 1002.9 1213 860.2 929.5 1207.5 1038.6 1253.5 892 962.5 800.9',
    '754.2 509.4 607.4 217.9 470.1 287 612.2 569.2 264.5 460 218.4 606.6 520.7 703.7',
];

/** The eight rays, clockwise from the top: each arm cut in two along its mitre. */
export const LOGOMARK_RAYS = [
    '896.65 707.35 925.6 619.6 1042.4 274.2 896.8 224.9 741.1 686.2',
    '896.65 707.35 1052.2 728.5 1286 613.3 1218.1 475.5 925.6 619.6',
    '842.5 899.4 860.2 929.5 1207.5 1038.6 1253.5 892 962.5 800.9',
    '842.5 899.4 722.5 997.9 865.6 1282.1 1002.9 1213 860.2 929.5',
    '613.25 782.15 556.7 895 445.6 1223.7 591.2 1272.9 750.5 800.9',
    '613.25 782.15 476 763.4 214 890.4 281 1028.6 556.7 895',
    '637.45 606.55 612.2 569.2 264.5 460 218.4 606.6 520.7 703.7',
    '637.45 606.55 754.2 509.4 607.4 217.9 470.1 287 612.2 569.2',
];

export const SPINNER_CLASS = 'ownstudio-spinner';

/** The spinner's markup: one SVG, sized by its container's font (1em) unless the CSS says otherwise. */
export function ownTechSpinnerSvg(): string {
    const arms = LOGOMARK_ARMS.map(points => `<polygon points="${points}"/>`).join('');
    const rays = LOGOMARK_RAYS.map((points, i) => `<polygon class="r${i}" points="${points}"/>`).join('');
    return `<svg class="${SPINNER_CLASS}" viewBox="0 0 1500 1500" aria-hidden="true" focusable="false">`
        + `<g class="base">${arms}</g><g class="rays">${rays}</g></svg>`;
}
