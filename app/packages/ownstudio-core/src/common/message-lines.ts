// SPDX-License-Identifier: LGPL-2.1-only
/**
 * Messages are read in short lines (Luiz, W10's bench session, 2026-12-14): one sentence per line, and the
 * message never wider than a third of the window (the CSS rule `.ownstudio-message`). A sentence ends at
 * ". ", "? " or "! " followed by a capital, a digit, a quote or a bracket; a line break already in the
 * text is kept.
 */
export function messageLines(text: string): string[] {
    return text.split('\n')
        .flatMap(line => line.split(/(?<=[.?!])\s+(?=[A-Z0-9"“'(Ω])/))
        .map(line => line.trim())
        .filter(line => line.length > 0);
}
