// SPDX-License-Identifier: LGPL-2.1-only
// Plan U18: how the timeline strip draws a dot.
import { TimelineDot, TimelineLane } from './setup-protocol.js';

/** The colour, label and icon of each event (branch lanes storyboard, A2: Q283). Icons are drawn around (0, 0). */
export const EVENT_STYLE: Record<string, { colour: string; label: string; icon: string }> = {
    create: { colour: '#f0dc55', label: 'new setup', icon: 'M0 -5L1.5 -1.5L5 -1.5L2.3 1L3.2 5L0 2.6L-3.2 5L-2.3 1L-5 -1.5L-1.5 -1.5Z' },
    example: { colour: '#f0dc55', label: 'example', icon: 'M-4 -5H3L4 -4V5H-4ZM-2 -2H2M-2 1H2' },
    canvas: { colour: '#8ea29c', label: 'canvas', icon: 'M-5 -4H-1V0H-5ZM1 0H5V4H1ZM-1 -2H3V0' },
    code: { colour: '#e2ebe8', label: 'your own commit', icon: 'M-5 0H-2M2 0H5M-2 0A2 2 0 1 0 2 0A2 2 0 1 0 -2 0' },
    design: { colour: '#b49cf0', label: 'design', icon: 'M-5 -3H5M-5 3H5M-1 -5V-1M2 1V5' },
    build: { colour: '#6bb3e3', label: 'build', icon: 'M-5 0L-1.5 4L5 -4' },
    flash: { colour: '#6bb3e3', label: 'upload', icon: 'M0 -5V2M-3 -2L0 -5L3 -2M-5 5H5' },
    run: { colour: '#e0a526', label: 'capture on the board', icon: 'M-6 1H-3L-1 -5L1 5L3 1H6' },
    simulate: { colour: '#5cc489', label: 'simulation', icon: 'M-6 0C-4 -7 -2 -7 0 0S4 7 6 0' },
    milestone: { colour: '#f0dc55', label: 'milestone', icon: 'M0 -5L5 0L0 5L-5 0Z' },
    save: { colour: '#8ea29c', label: 'kept work', icon: 'M-4 -4H4V4H-4ZM-2 -4V-1H2V-4' },
    restore: { colour: '#8ea29c', label: 'restore', icon: 'M-4 -2A5 5 0 1 1 -5 2M-5 -5V-2H-2' },
    library: { colour: '#9fd0f5', label: 'library', icon: 'M-5 -5V5M-2 -5V5M1 -4L5 4' },
    update: { colour: '#6bb3e3', label: 'OwnTech Core update', icon: 'M0 -5V2M-3 -1L0 2L3 -1M-5 5H5' },
    share: { colour: '#5cc489', label: 'shared on GitHub', icon: 'M-4 4A6 6 0 0 1 2 -2M-1 -4H3V0' },
    // K2, K4: a skill added or updated (the agents' instructions in .agents/skills/)
    skill: { colour: '#7fd1c1', label: 'skill', icon: 'M0 -5L1.5 -1.5L5 0L1.5 1.5L0 5L-1.5 1.5L-5 0L-1.5 -1.5Z' },
    // T6: a Timing check, a stopwatch, green or red by its verdict (dotStyle)
    timing: { colour: '#8ea29c', label: 'Timing check', icon: 'M-4.5 1A4.5 4.5 0 1 0 4.5 1A4.5 4.5 0 1 0 -4.5 1M0 1V-1.5M-1.5 -5.5H1.5M0 -5.5V-3.5' },
};

/** A dot's style: a timing dot is green when its check passed, red when it failed (T6, frame T-7). */
export function dotStyle(dot: TimelineDot): { colour: string; label: string; icon: string } {
    const style = EVENT_STYLE[dot.event] ?? EVENT_STYLE.code;
    if (dot.event === 'timing' && dot.verdict) {
        return { ...style, colour: dot.verdict === 'PASS' ? '#5cc489' : '#ef6b5b', label: `Timing check ${dot.verdict === 'PASS' ? '✓' : '✕'}` };
    }
    return style;
}

/** "design: L 47 µH" → "L 47 µH": the event is already shown by the dot. */
export function dotLabel(dot: TimelineDot): string {
    const text = dot.summary.replace(/^(canvas|design|milestone|simulation|example|setup|code|shared|skill|timing check):\s*/i, '');
    return text.length > 28 ? `${text.slice(0, 27)}…` : text;
}

export interface ShownDot { dots: TimelineDot[]; last: TimelineDot; forks: string[] }

const BURST_GAP_MS = 60_000;

/** A value chosen on a Design sheet ("design: L 45.8 µH"), not gains written into the code. */
const mergeable = (dot: TimelineDot): boolean => dot.event === 'canvas' || (dot.event === 'design' && !/ in control\.cpp$/.test(dot.summary));

/**
 * #67: the events as the strip shows them. A burst of slider or canvas moves, each within a minute of the
 * one before, is one event; nothing else merges, and the dot where a branch leaves, or where the setup is
 * now, always closes its event, so that both stay in sight. The commits stay as they are.
 */
export function shownDots(dots: TimelineDot[], forks: Record<string, string[]> = {}, head?: string): ShownDot[] {
    const shown: ShownDot[] = [];
    for (const dot of dots) {
        const group = shown[shown.length - 1];
        const last = group?.last;
        if (last && mergeable(dot) && mergeable(last) && dot.event === last.event && !group.forks.length && last.commit !== head
            && new Date(dot.date).getTime() - new Date(last.date).getTime() <= BURST_GAP_MS) {
            group.dots.push(dot);
            group.last = dot;
            group.forks = forks[dot.commit] ?? [];
        } else {
            shown.push({ dots: [dot], last: dot, forks: forks[dot.commit] ?? [] });
        }
    }
    return shown;
}

/** "L 45.8 µH" → name L, number 45.8, unit µH. */
function choice(summary: string): { name: string; number: string; unit: string } | undefined {
    const m = /^design: (?:undo: |redo: )*(L|C) ([\d.]+) ?(\S+)/.exec(summary);
    return m ? { name: m[1], number: m[2], unit: m[3] } : undefined;
}

/** What a merged event says: from what to what for each value, or what the canvas's last change was. */
export function burstText(shown: ShownDot, line: TimelineDot[]): string {
    const first = line.findIndex(d => d.commit === shown.dots[0].commit);
    const parts: string[] = [];
    for (const name of ['L', 'C']) {
        const inside = shown.dots.map(d => choice(d.summary)).filter(c => c?.name === name);
        if (!inside.length) { continue; }
        const before = line.slice(0, Math.max(0, first)).map(d => choice(d.summary)).filter(c => c?.name === name).pop() ?? (inside.length > 1 ? inside[0] : undefined);
        const now = inside[inside.length - 1]!;
        parts.push(!before ? `${name} ${now.number} ${now.unit}`
            : `${name} ${before.number}${before.unit === now.unit ? '' : ` ${before.unit}`} → ${now.number} ${now.unit}`);
    }
    return parts.length ? parts.join(', ') : dotLabel(shown.last);
}

/** The hover text of an event: what, when, and which branches leave there. */
export function shownTitle(shown: ShownDot, line: TimelineDot[]): string {
    const label = EVENT_STYLE[shown.last.event] ? dotStyle(shown.last).label : shown.last.event;
    const when = new Date(shown.last.date).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
    const count = shown.dots.length;
    const minutes = Math.max(1, Math.round((new Date(shown.last.date).getTime() - new Date(shown.dots[0].date).getTime()) / 60_000));
    return [
        count > 1 ? `${label} · ${count} changes in ${minutes} min` : `${label} · ${shown.last.summary.replace(/^(timing check|\w+):\s*/, '')}`,
        count > 1 ? burstText(shown, line) : '',
        shown.last.ai ? `AI · ${shown.last.ai}` : '',
        shown.forks.length ? `a branch leaves here: ${shown.forks.join(', ')}` : '',
        `${when} · ${shown.last.commit.slice(0, 7)} · click to preview`,
    ].filter(Boolean).join('\n');
}

// --- V13 (Q276, Q281): lanes where the history forks ---------------------------------------------------------

/** The line being worked on and two lanes are drawn; the others wait behind "n more lanes". */
export const VISIBLE_LANES = 3;
/** The strip's height with 1, 2, 3 lanes (branch lanes storyboard, A2). */
export const STRIP_HEIGHTS = [44, 72, 100];

/** A lane as the strip draws it: under the line, starting after the event it leaves from (`column`). */
export interface LaneRow { name: string; from: string; column: number; shown: ShownDot[] }

/**
 * Which lanes are drawn, and in what order: the lanes the user brought forward (`promoted`, the last first), then
 * the most recent; hidden ones only when brought forward. The rest go behind "n more lanes", hidden or not.
 */
export function laneRows(line: ShownDot[], lanes: TimelineLane[], promoted: string[] = [], head?: string): { rows: LaneRow[]; more: TimelineLane[] } {
    const forward = (name: string) => promoted.lastIndexOf(name);
    const candidates = lanes.filter(l => !l.hidden || forward(l.name) >= 0)
        .map((lane, order) => ({ lane, order }))
        .sort((a, b) => forward(b.lane.name) - forward(a.lane.name) || a.order - b.order)
        .map(x => x.lane)
        .slice(0, VISIBLE_LANES - 1);
    const rows = candidates.map(lane => ({ name: lane.name, from: lane.from, shown: shownDots(lane.dots, {}, head),
        column: line.findIndex(s => s.dots.some(d => d.commit === lane.from)) }));
    return { rows, more: lanes.filter(l => !candidates.includes(l)) };
}
