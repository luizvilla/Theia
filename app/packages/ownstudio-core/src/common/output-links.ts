// SPDX-License-Identifier: LGPL-2.1-only
// #62: "src/main.cpp:161:13: error: …" in Build output is a link to the line.

export interface OutputPlace { start: number; end: number; path: string; line: number; column: number }

/** The places a line of compiler output names: a path with a code extension, its line, perhaps its column. */
export function outputPlaces(text: string): OutputPlace[] {
    const found: OutputPlace[] = [];
    const pattern = /((?:[A-Za-z]:)?[^\s:"'()<>|]+\.(?:cpp|cc|cxx|c|hpp|hh|h|S|ino|dts|dtsi|overlay|conf|ini|py|txt|cmake)):(\d+)(?::(\d+))?/g;
    for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
        found.push({ start: m.index, end: m.index + m[0].length, path: m[1], line: Number(m[2]), column: Number(m[3] ?? 1) });
    }
    return found;
}
