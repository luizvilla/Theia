// SPDX-License-Identifier: LGPL-2.1-only
// K2 (#134, Q355, Q357, frame 68): the setup's skills as the AI tab and Settings › Updates show them.

/** One skill of the setup, as ownstudio_lab.skills status reports it. */
export interface SetupSkill {
    name: string;
    title: string;
    description: string;
    /** SKILL.md, relative to the setup folder. */
    path: string;
    source: 'board' | 'added';
    edited: boolean;
    update: boolean;
    license?: string;
    problem?: string;
    /** K4: where an added skill came from, a folder or a GitHub address. */
    from?: string;
}

/** K4: what adding a skill gives: the skill added, or the skills to choose from when the source holds several. */
export type SkillAdded = { added: string; commit: string; licence: boolean } | { choose: { name: string; description: string }[] };

export interface SkillsUpdate { moved: string[]; kept: string[]; commit: string | null }

const LABELS: Record<string, string> = {
    'owntech-sdk': 'SDK calls', 'twist': 'Twist', 'buck-tuning': 'Buck tuning', 'ownstudio': 'OwnStudio', 'grilling': 'Grilling',
};

/** The button's two words: the board's skills have their own, others their name in words. */
export function skillLabel(name: string): string {
    if (LABELS[name]) { return LABELS[name]; }
    const words = name.replace(/[-_]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What the button's hover says: what it covers, then whose it is. */
export function skillHover(skill: SetupSkill): string {
    const lines = [skill.problem ? `This skill cannot be read: ${skill.problem}` : skill.description];
    if (skill.edited) { lines.push('Edited in this setup: updates never replace it.'); }
    if (skill.from) { lines.push(`Added from ${skill.from}.`); }
    if (skill.license) { lines.push(`Its licence: ${skill.license}`); }
    lines.push(`Click to open ${skill.path}.`);
    return lines.join('\n');
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Settings › Updates' Skills line: Update only for unedited skills; an edited one is named in the hover. */
export function skillsLine(skills: SetupSkill[] | undefined): { sub: string; hover: string; update: boolean } {
    if (!skills) { return { sub: 'not read yet', hover: '', update: false }; }
    const fresh = skills.filter(s => s.update && !s.edited);
    const kept = skills.filter(s => s.update && s.edited);
    const hover = [
        ...fresh.map(s => `${skillLabel(s.name)}: a newer version from the board.`),
        ...kept.map(s => `${skillLabel(s.name)}: a newer version, not applied: you edited this skill.`),
    ].join('\n');
    if (fresh.length) {
        return { sub: `${plural(fresh.length, 'update')}: ${fresh.map(s => skillLabel(s.name)).join(', ')}`, hover, update: true };
    }
    if (kept.length) {
        return { sub: `up to date; ${plural(kept.length, 'edited skill')} kept as you made ${kept.length === 1 ? 'it' : 'them'}`, hover, update: false };
    }
    return { sub: `${plural(skills.length, 'skill')}, up to date`, hover, update: false };
}
