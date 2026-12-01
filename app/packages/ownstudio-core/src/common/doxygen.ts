// SPDX-License-Identifier: LGPL-2.1-only
// #62: clangd renders a Doxygen comment as sections in the hover, but sends it as written with a
// completion or a signature. This gives both the hover's sections.

const COMMAND = /(?:^|\n)\s*[@\\](brief|details|param(?:\s*\[[a-z, ]*\])?|tparam|returns?|retval|note|warning|attention|pre|post|see|sa)(?![A-Za-z])/;

const TITLE: Record<string, string> = { brief: 'Brief', details: 'Details', return: 'Returns', returns: 'Returns', retval: 'Returns',
    note: 'Note', warning: 'Warning', attention: 'Warning', pre: 'Precondition', post: 'Postcondition', see: 'See also', sa: 'See also' };

export function isDoxygen(text: string): boolean {
    return COMMAND.test(text);
}

const prose = (text: string): string => text.split(/\n\s*\n/).map(p => p.split('\n').map(l => l.trim()).join('\n').trim()).filter(Boolean).join('\n\n');

/** The comment as the hover shows it: Brief, Parameters, Returns, Details, then notes and warnings. */
export function doxygenMarkdown(text: string): string {
    if (!isDoxygen(text)) {
        return text;
    }
    const parts: { command: string; body: string }[] = [];
    let rest = text;
    for (let m = COMMAND.exec(rest); m; m = COMMAND.exec(rest)) {
        const before = rest.slice(0, m.index);
        if (parts.length) { parts[parts.length - 1].body += before; } else if (before.trim()) { parts.push({ command: 'details', body: before }); }
        parts.push({ command: m[1].replace(/\s*\[.*/, ''), body: '' });
        rest = rest.slice(m.index + m[0].length);
    }
    parts[parts.length - 1].body += rest;
    const parameters: string[] = [];
    const sections = new Map<string, string[]>();
    const add = (title: string, body: string) => { if (body) { sections.set(title, [...(sections.get(title) ?? []), body]); } };
    for (const { command, body } of parts) {
        if (command === 'param' || command === 'tparam') {
            const m = /^\s*(\S+)\s*([^]*)$/.exec(body);
            if (m) { parameters.push(`- \`${m[1]}\`${m[2].trim() ? ` - ${m[2].trim().replace(/\s+/g, ' ')}` : ''}`); }
        } else if (command === 'brief') {
            // A blank line ends the brief description; what follows is the detailed one.
            const [first, ...more] = body.split(/\n\s*\n/);
            add('Brief', prose(first));
            add('Details', prose(more.join('\n\n')));
        } else {
            add(TITLE[command] ?? 'Details', prose(body));
        }
    }
    if (parameters.length) { sections.set('Parameters', parameters); }
    return ['Brief', 'Parameters', 'Returns', 'Details', 'Note', 'Warning', 'Precondition', 'Postcondition', 'See also']
        .filter(title => sections.has(title))
        .map(title => `### ${title}\n\n${sections.get(title)!.join(title === 'Parameters' ? '\n' : '\n\n')}`).join('\n\n---\n');
}
