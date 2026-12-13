// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b: what Setup settings shows, without the window (frames 31, 45–57).
import type { LibraryRow } from './setup-protocol.js';

export type SettingsSection = 'libraries' | 'updates' | 'sharing' | 'people';

export const settingsSections: { id: SettingsSection; label: string; icon: string; comes: string }[] = [
    { id: 'libraries', label: 'Libraries', icon: 'library', comes: '' },
    { id: 'updates', label: 'Updates', icon: 'sync', comes: 'Core, libraries and colleagues, with Look for updates (slice 3b, L2).' },
    { id: 'sharing', label: 'Sharing', icon: 'cloud-upload', comes: '' },
    { id: 'people', label: 'People', icon: 'person', comes: '' },
];

/** The chip of a row (frame 31): only what the person should notice; a pinned library shows its pin on hover. */
export function libraryChip(row: LibraryRow): { kind: 'recommended' | 'unpinned' | 'edited'; text: string } | undefined {
    if (!row.enabled && row.recommended) { return { kind: 'recommended', text: 'recommended' }; }
    if (row.edited) { return { kind: 'edited', text: 'your change ✎' }; }
    if (row.fork) { return { kind: 'edited', text: 'your change, on your fork' }; }
    if (row.enabled && row.status === 'not pinned') { return { kind: 'unpinned', text: 'not pinned' }; }
    return undefined;
}

/** ⓘ: the pin, the advanced view (Luiz's review: "Pinned to is not necessary… a more advanced view"). */
export function libraryPinHover(row: LibraryRow): string {
    if (!row.pin) {
        return row.status === 'not pinned'
            ? 'Not pinned: it could not be reached when it was added. The next build takes its newest code.'
            : 'Taken as written in src/app.ini';
    }
    if (row.edited) {
        return `Kept at the version you built with: ${row.pin.slice(0, 7)} · edited here, ${row.edited.unpublished ? 'not shared yet' : 'as it was pinned'}`
            + (row.edited.dirty ? '\nChanges not kept yet: Done editing keeps them.' : '') + `\nIn libs/${row.name}, from ${row.edited.origin}.`;
    }
    return `Kept at the version you built with: ${row.pin.slice(0, 7)}` + (row.branch ? `, from ${row.branch}` : '')
        + (row.fork ? `, on your fork` : '') + '\nWritten in src/app.ini; every timeline dot keeps it.';
}

/** Q343: the pull request's chip: proposed, merged, or closed without it. */
export function proposalChip(p: LibraryRow['proposal']): { text: string; tone: 'open' | 'merged' | 'closed' } | undefined {
    if (!p) { return undefined; }
    if (p.merged) { return { text: `merged by OwnTech · #${p.number}`, tone: 'merged' }; }
    return p.state === 'open' ? { text: `proposed · #${p.number}`, tone: 'open' } : { text: `not taken · #${p.number}`, tone: 'closed' };
}

/** ⓘ beside "Who can see it" (frame 45): what is shared, on hover. */
export const SHARED_WHAT = 'Shared: the canvas, the firmware, the reports, and the timeline of this branch.\n'
    + 'Not shared: the records (raw captures).\n'
    + 'Public: your fork of OwnTech\'s Core; anyone can see it.\n'
    + 'Private: a private repository of yours; only the people you invite.';

/** Initials for an avatar: "jean" → "j", "marie-c" → "m". */
export const initial = (login: string): string => (login.trim()[0] ?? '?').toLowerCase();
