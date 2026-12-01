// SPDX-License-Identifier: LGPL-2.1-only
// #60: the setup's HTML reports (ownstudio/reports), as shown in the centre.

export const isReport = (path: string): boolean => /\/ownstudio\/reports\/[^/]+\.html$/.test(path);

/** Reports made before #60 said PASS over lines that judged nothing: shown as Recorded, the file untouched. */
export function shownReport(html: string): string {
    return /<td>(PASS|FAIL|BLOCKED)<\/td>/.test(html) ? html : html.replace('<strong>PASS</strong>', '<strong>Recorded</strong>');
}
