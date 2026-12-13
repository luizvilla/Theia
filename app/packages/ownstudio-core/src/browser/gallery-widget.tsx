// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L4 (frame 46; Q336, Q339, Q340): File → Open from GitHub…, a gallery of the setups shared by the people
// followed in Setup settings › People (OwnTech always), and of the private ones shared with you. Each card is drawn
// from its setup.yaml (its canvas, the author, the board, the comment written when sharing); a click makes your copy
// in ~/OwnStudio/setups, the author as a remote, and opens it. Nothing to copy or paste.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ApplicationShell, WidgetManager, codicon } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { CommandContribution, CommandRegistry, MessageService } from '@theia/core/lib/common';
import URI from '@theia/core/lib/common/uri';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { Gallery, GalleryCard, SetupService } from '../common/setup-protocol.js';
import { OWNTECH, avatarColour, byline, cardsOf, personLabel, thumbLayout } from '../common/gallery.js';
import { SETUP_SETTINGS_COMMAND } from './setup-settings-widget.js';

export const GALLERY_WIDGET_ID = 'ownstudio.gallery';
export const OPEN_FROM_GITHUB_COMMAND = { id: 'ownstudio.setup.openFromGitHub', label: 'Open from GitHub…', category: 'File' };

@injectable()
export class GalleryWidget extends ReactWidget {
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(CommandRegistry) protected readonly commands: CommandRegistry;
    @inject(MessageService) protected readonly messages: MessageService;

    protected gallery: Gallery | undefined;
    protected problem: string | undefined;
    protected who: string | undefined;
    protected opening: string | undefined;
    protected asked = 0;

    @postConstruct()
    protected init(): void {
        this.id = GALLERY_WIDGET_ID;
        this.title.label = 'Open from GitHub';
        this.title.caption = 'Setups shared by the people you follow';
        this.title.iconClass = codicon('github');
        this.title.closable = true;
        this.addClass('ownstudio-gallery');
        this.node.tabIndex = 0;
    }

    protected override onActivateRequest(): void {
        this.node.focus();
    }

    /** Fetched each time the gallery opens: what the people followed shared since. */
    async refresh(): Promise<void> {
        const asked = ++this.asked;
        this.problem = undefined;
        this.update();
        try {
            const g = await this.setups.gallery();
            if (asked !== this.asked) { return; }
            this.gallery = g;
            if (this.who && !g.people.some(p => p.login === this.who)) { this.who = undefined; }
        } catch (error) {
            if (asked !== this.asked) { return; }
            this.problem = error instanceof Error ? error.message : String(error);
        }
        this.update();
    }

    protected key(c: GalleryCard): string { return `${c.owner}/${c.repo}/${c.branch || c.invitation}`; }

    protected async openCard(card: GalleryCard): Promise<void> {
        if (this.opening) { return; }
        this.opening = this.key(card);
        this.update();
        const progress = await this.messages.showProgress({ text: `Making your copy of "${card.name}"…` });
        try {
            const out = await this.setups.openCard(card);
            progress.cancel();
            await this.workspace.open(new URI(`file://${out.setup}`), { preserveWindow: true });
        } catch (error) {
            progress.cancel();
            this.messages.error(`"${card.name}" could not be opened: ${error instanceof Error ? error.message : error}`);
        } finally {
            this.opening = undefined;
            this.update();
        }
    }

    protected render(): React.ReactNode {
        const g = this.gallery;
        const cards = g ? cardsOf(g.cards, this.who) : [];
        const now = Date.now();
        return <div className='ownstudio-gallery-body'>
            <div className='ownstudio-gallery-head'>
                <span className={'ownstudio-chip' + (!this.who ? ' ownstudio-chip-on' : '')} data-gallery-chip='' onClick={() => { this.who = undefined; this.update(); }}>All</span>
                {g?.people.map(p => <span key={p.login} className={'ownstudio-chip' + (this.who === p.login ? ' ownstudio-chip-on' : '')}
                    data-gallery-chip={p.login} onClick={() => { this.who = p.login; this.update(); }}>{personLabel(p.login)}</span>)}
                <a href='#' className='ownstudio-gallery-people' data-gallery-people
                    onClick={e => { e.preventDefault(); void this.commands.executeCommand(SETUP_SETTINGS_COMMAND.id, 'people'); }}>
                    <span className={codicon('person')} /> People…</a>
            </div>
            {this.problem && <div className='ownstudio-settings-said' data-gallery-problem>{this.problem}</div>}
            {!g && !this.problem && <div className='ownstudio-muted' data-gallery-reading>Looking at what the people you follow shared…</div>}
            {g && !!g.unreachable.length && <div className='ownstudio-muted' data-gallery-unreachable>
                GitHub did not answer for {g.unreachable.map(personLabel).join(', ')}.</div>}
            {g && !cards.length && <div className='ownstudio-muted' data-gallery-empty>
                {this.who === OWNTECH ? "OwnTech's examples are in File → Examples; nothing shared on GitHub yet."
                    : this.who ? `${personLabel(this.who)} has shared nothing yet.` : 'Nothing shared yet by the people you follow: follow someone in People…'}</div>}
            <div className='ownstudio-gallery-grid'>
                {cards.map(c => <div key={this.key(c)} className={'ownstudio-gallery-card' + (this.opening === this.key(c) ? ' ownstudio-opening' : '')}
                    data-gallery-card={this.key(c)} title={c.invitation ? 'Accept the invitation and make your copy' : 'Make your copy and open it'}
                    onClick={() => void this.openCard(c)}>
                    {this.renderThumb(c)}
                    <div className='ownstudio-gallery-name'>{c.private && <span className={codicon('lock')} title='Private: shared with you' />} {c.name}</div>
                    <div className='ownstudio-gallery-by' data-gallery-by>{byline(c, now)}</div>
                    {c.what && <div className='ownstudio-gallery-what' data-gallery-what>“{c.what}”</div>}
                </div>)}
            </div>
        </div>;
    }

    protected renderThumb(c: GalleryCard): React.ReactNode {
        const layout = thumbLayout(c.canvas, c.board);
        const tint = avatarColour(c.owner);
        return <svg className='ownstudio-gallery-thumb' viewBox='0 0 184 92' data-gallery-thumb={layout.boxes.length}>
            <rect x='0' y='0' width='184' height='92' rx='6' fill='#1a1f1d' />
            {layout.lines.map((l, i) => <line key={i} {...l} stroke='#8ea29c' strokeWidth='1.5' />)}
            {layout.boxes.map(b => <g key={b.id}>
                <rect x={b.x} y={b.y} width={b.w} height={b.h} rx='4' fill='#202624' stroke={b.board ? tint : '#5a625f'} />
                {b.board && <rect x={b.x} y={b.y} width={b.w} height='10' rx='3' fill={tint} />}
                <text x={b.x + b.w / 2} y={b.y + b.h - 6} fontSize='8' textAnchor='middle' fill='#d6dcda'>{b.part}</text>
            </g>)}
            {!layout.boxes.length && <text x='92' y='50' fontSize='10' textAnchor='middle' fill='#8ea29c'>its canvas shows once accepted</text>}
        </svg>;
    }
}

@injectable()
export class GalleryContribution implements CommandContribution {
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    async open(): Promise<GalleryWidget> {
        const widget = await this.widgets.getOrCreateWidget<GalleryWidget>(GALLERY_WIDGET_ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        }
        void widget.refresh();
        await this.shell.activateWidget(widget.id);
        return widget;
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(OPEN_FROM_GITHUB_COMMAND, { execute: () => this.open() });
    }
}
