// SPDX-License-Identifier: LGPL-2.1-only
// Windows rush (docs/windows-rush.md): trial feedback, written where she works and kept on her machine.

export type FeedbackWeight = 'blocked' | 'annoying' | 'idea';

export const FEEDBACK_WEIGHTS: { weight: FeedbackWeight; label: string }[] = [
    { weight: 'blocked', label: 'Blocked me' },
    { weight: 'annoying', label: 'Annoying' },
    { weight: 'idea', label: 'Idea' },
];

export interface FeedbackNote {
    doing: string;
    happened: string;
    weight: FeedbackWeight;
    /** A pasted screenshot, as a data: URL (image/png). */
    screenshot?: string;
    /** What the window knew: the setup, the board, the view, the app's build. */
    context: Record<string, unknown>;
    /** 'person' from the Feedback box, 'agent' from the ownstudio-feedback skill. */
    from: 'person' | 'agent';
}

/** The note as Markdown: what the person wrote, then the context as a list. */
export function feedbackMarkdown(note: FeedbackNote, when: Date): string {
    const weight = FEEDBACK_WEIGHTS.find(w => w.weight === note.weight)?.label ?? note.weight;
    const lines = [
        `# ${weight}: ${firstLine(note.happened) || firstLine(note.doing) || 'note'}`,
        '',
        `${when.toISOString()} · from ${note.from === 'agent' ? 'the AI agent' : 'the person'}`,
        '',
        '## What I was doing', '', note.doing.trim() || '-', '',
        '## What happened', '', note.happened.trim() || '-', '',
    ];
    if (note.screenshot) {
        lines.push('![screenshot](screenshot.png)', '');
    }
    lines.push('## Context', '');
    for (const [key, value] of Object.entries(note.context)) {
        lines.push(`- ${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
    }
    return lines.join('\n') + '\n';
}

/** The folder name of a note: its time, safe on Windows (no colons). */
export function feedbackFolderName(when: Date): string {
    return when.toISOString().replace(/[:]/g, '-').replace(/\..*$/, '');
}

function firstLine(text: string): string {
    const line = text.trim().split('\n')[0] ?? '';
    return line.length > 70 ? line.slice(0, 69) + '…' : line;
}
