// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b: what Setup settings shows, without the window (frames 31, 45–57).
import type { LibraryRow } from './setup-protocol.js';

export type SettingsSection = 'libraries' | 'updates' | 'sharing' | 'people';

export const settingsSections: { id: SettingsSection; label: string; icon: string; comes: string }[] = [
    { id: 'libraries', label: 'Libraries', icon: 'library', comes: '' },
    { id: 'updates', label: 'Updates', icon: 'sync', comes: 'Core, libraries and colleagues, with Look for updates (slice 3b, L2).' },
    { id: 'sharing', label: 'Sharing', icon: 'cloud-upload', comes: '' },
    { id: 'people', label: 'People', icon: 'person', comes: 'Whose setups you follow (slice 3b, L4).' },
];

/** The chip of a row (frame 31): only what the person should notice; a pinned library shows its pin on hover. */
export function libraryChip(row: LibraryRow): { kind: 'recommended' | 'unpinned'; text: string } | undefined {
    if (!row.enabled && row.recommended) { return { kind: 'recommended', text: 'recommended' }; }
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
    return `Kept at the version you built with: ${row.pin.slice(0, 7)}` + (row.branch ? `, from ${row.branch}` : '')
        + '\nWritten in src/app.ini; every timeline dot keeps it.';
}

/** ⓘ beside "Who can see it" (frame 45): what is shared, on hover. */
export const SHARED_WHAT = 'Shared: the canvas, the firmware, the reports, and the timeline of this branch.\n'
    + 'Not shared: the records (raw captures).\n'
    + 'Public: your fork of OwnTech\'s Core; anyone can see it.\n'
    + 'Private: a private repository of yours; only the people you invite.';

/** Initials for an avatar: "jean" → "j", "marie-c" → "m". */
export const initial = (login: string): string => (login.trim()[0] ?? '?').toLowerCase();
