// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L4 (frames 46, 56; Q336, Q339): what the gallery of File → Open from GitHub… and Settings › People
// show, as plain functions: when a card was shared, its byline, the filter by person, the People line, and the
// card's picture laid out from its setup.yaml canvas (no image file in the setup).
import type { GalleryCard, Person } from './setup-protocol.js';

export const OWNTECH = 'owntech-foundation';

const DAY = 86_400_000;

/** "today", "yesterday", "3 days", "last week", "3 weeks", "2 months", "last year". */
export function sharedAgo(date: string, now: number): string {
    const t = Date.parse(date);
    if (!date || Number.isNaN(t)) { return ''; }
    const days = Math.floor((now - t) / DAY);
    if (days < 1) { return 'today'; }
    if (days < 2) { return 'yesterday'; }
    if (days < 7) { return `${days} days`; }
    if (days < 14) { return 'last week'; }
    if (days < 60) { return `${Math.floor(days / 7)} weeks`; }
    if (days < 365) { return `${Math.floor(days / 30)} months`; }
    return days < 730 ? 'last year' : `${Math.floor(days / 365)} years`;
}

const AVATAR_COLOURS = ['#d0a040', '#b49cf0', '#4aa3e0', '#e07a5f', '#5cc489', '#e0a526'];
/** OwnTech green; anyone else a colour of their own, the same each time. */
export function avatarColour(login: string): string {
    if (login.toLowerCase() === OWNTECH) { return '#3fb27f'; }
    let h = 0;
    for (const ch of login.toLowerCase()) { h = (h * 31 + ch.charCodeAt(0)) >>> 0; }
    return AVATAR_COLOURS[h % AVATAR_COLOURS.length];
}

export const personLabel = (login: string): string => login.toLowerCase() === OWNTECH ? 'OwnTech' : login;
export const boardLabel = (board: string): string => board ? board.charAt(0).toUpperCase() + board.slice(1) : '';

/** Frame 46: "jean · Twist · 2 days"; an invitation not accepted yet says so. */
export function byline(card: GalleryCard, now: number): string {
    if (card.invitation) { return `${personLabel(card.owner)} invites you · private`; }
    return [personLabel(card.owner), boardLabel(card.board), card.owner.toLowerCase() === OWNTECH ? 'example' : sharedAgo(card.date, now)]
        .filter(Boolean).join(' · ');
}

/** The chips: All, then each person followed; a private card shared with you counts under its author. */
export function cardsOf(cards: GalleryCard[], who: string | undefined): GalleryCard[] {
    return who ? cards.filter(c => c.owner.toLowerCase() === who.toLowerCase()) : cards;
}

/** Frame 56's line under a person. */
export function peopleLine(p: Person): string {
    if (p.fixed) { return 'the examples'; }
    if (p.shared === undefined) { return ''; }
    return p.shared === 0 ? 'nothing shared yet' : `${p.shared} shared setup${p.shared === 1 ? '' : 's'}`;
}

export interface ThumbBox { id: string; part: string; x: number; y: number; w: number; h: number; board: boolean }
export interface ThumbLayout { boxes: ThumbBox[]; lines: { x1: number; y1: number; x2: number; y2: number }[] }

/**
 * The card's picture from its canvas: each part a box where the canvas put it, scaled into w × h; parts with no
 * position on a row; the board bigger. A canvas with nothing (an invitation's card) gives no boxes.
 */
export function thumbLayout(canvas: GalleryCard['canvas'], board: string, w = 184, h = 92): ThumbLayout {
    const nodes = canvas?.nodes ?? [];
    if (!nodes.length) { return { boxes: [], lines: [] }; }
    type N = { id: string; part: string; x?: number; y?: number };
    const placed = (nodes as N[]).map((n, i) => ({ ...n, x: n.x ?? i * 220, y: n.y ?? 0 }));
    const xs = placed.map(n => n.x), ys = placed.map(n => n.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const pad = 8, bw = 64, bh = 34, sw = 40, sh = 22;
    const sx = maxX > minX ? (w - 2 * pad - bw) / (maxX - minX) : 0;
    const sy = maxY > minY ? (h - 2 * pad - bh) / (maxY - minY) : 0;
    const boxes = placed.map(n => {
        const isBoard = n.part === board || n.id === 'board';
        const bx = maxX > minX ? pad + (n.x - minX) * sx : (w - (isBoard ? bw : sw)) / 2;
        const by = maxY > minY ? pad + (n.y - minY) * sy : (h - (isBoard ? bh : sh)) / 2;
        return { id: n.id, part: n.part, x: Math.round(bx), y: Math.round(by), w: isBoard ? bw : sw, h: isBoard ? bh : sh, board: isBoard };
    });
    const at = new Map(boxes.map(b => [b.id, b]));
    const lines = ((canvas?.wires ?? []) as { from?: { node: string }; to?: { node: string } }[]).flatMap(wr => {
        const a = at.get(wr.from?.node ?? ''), b = at.get(wr.to?.node ?? '');
        return a && b ? [{ x1: a.x + a.w / 2, y1: a.y + a.h / 2, x2: b.x + b.w / 2, y2: b.y + b.h / 2 }] : [];
    });
    return { boxes, lines };
}
