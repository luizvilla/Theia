// SPDX-License-Identifier: LGPL-2.1-only
// Windows rush (docs/windows-rush.md): a Feedback button in the status bar for the PhD trial. The box asks what she
// was doing, what happened and how much it weighed; a screenshot pasted into it (Win+Shift+S, then Ctrl+V) is kept.
// Each note goes to <OwnStudio home>/feedback/<time>/ on her machine, with what the window knew.
import { inject, injectable } from '@theia/core/shared/inversify';
import { Command, CommandContribution, CommandRegistry, MessageService } from '@theia/core/lib/common';
import { ApplicationShell, FrontendApplicationContribution, StatusBar, StatusBarAlignment } from '@theia/core/lib/browser';
import { AbstractDialog } from '@theia/core/lib/browser/dialogs';
import { SetupService } from '../common/setup-protocol.js';
import { FEEDBACK_WEIGHTS, FeedbackNote, FeedbackWeight } from '../common/feedback.js';
import { MissionService } from './mission-service.js';
import { BoardModel } from './board-model.js';

export const FEEDBACK: Command = { id: 'ownstudio.feedback', label: 'OwnStudio: Feedback…' };
export const FEEDBACK_FOLDER: Command = { id: 'ownstudio.feedback.folder', label: 'OwnStudio: Open the feedback folder' };
export const QUESTIONNAIRE: Command = { id: 'ownstudio.feedback.questionnaire', label: 'OwnStudio: Trial questionnaire' };

type Answer = Omit<FeedbackNote, 'context' | 'from'>;

export class FeedbackDialog extends AbstractDialog<Answer | undefined> {
    protected weight: FeedbackWeight = 'annoying';
    protected screenshot: string | undefined;
    protected readonly doing: HTMLTextAreaElement;
    protected readonly happened: HTMLTextAreaElement;
    protected readonly shot: HTMLElement;

    constructor(onFolder: () => void, onQuestionnaire: () => void) {
        super({ title: 'Feedback' });
        this.contentNode.classList.add('ownstudio-feedback');
        const field = (label: string, placeholder: string) => {
            const title = document.createElement('div');
            title.className = 'ownstudio-feedback-label';
            title.textContent = label;
            const area = document.createElement('textarea');
            area.placeholder = placeholder;
            area.rows = 3;
            area.className = 'theia-input';
            this.contentNode.append(title, area);
            this.addUpdateListener(area, 'input');
            return area;
        };
        this.doing = field('What were you doing?', 'e.g. simulating the buck example after changing L');
        this.happened = field('What happened?', 'what you saw, what you expected');
        const weights = document.createElement('div');
        weights.className = 'ownstudio-feedback-weights';
        for (const { weight, label } of FEEDBACK_WEIGHTS) {
            const button = this.createButton(label);
            button.classList.add('secondary');
            button.dataset.weight = weight;
            button.classList.toggle('ownstudio-on', weight === this.weight);
            button.onclick = () => {
                this.weight = weight;
                weights.querySelectorAll('button').forEach(b => b.classList.toggle('ownstudio-on', b.dataset.weight === weight));
                this.update();
            };
            weights.appendChild(button);
        }
        this.contentNode.appendChild(weights);
        this.shot = document.createElement('div');
        this.shot.className = 'ownstudio-feedback-shot';
        this.shot.textContent = 'Screenshot: press Win+Shift+S, then Ctrl+V here.';
        this.contentNode.appendChild(this.shot);
        this.contentNode.addEventListener('paste', event => this.paste(event as ClipboardEvent));
        const links = document.createElement('div');
        links.className = 'ownstudio-feedback-links';
        const link = (text: string, run: () => void) => {
            const a = document.createElement('a');
            a.textContent = text;
            a.href = '#';
            a.onclick = e => { e.preventDefault(); run(); };
            links.appendChild(a);
        };
        link('Open the feedback folder', onFolder);
        link('Daily check-in and end-of-trial questionnaire', onQuestionnaire);
        this.contentNode.appendChild(links);
        this.appendCloseButton('Cancel');
        this.appendAcceptButton('Save');
    }

    protected paste(event: ClipboardEvent): void {
        const item = Array.from(event.clipboardData?.items ?? []).find(i => i.type.startsWith('image/'));
        const file = item?.getAsFile();
        if (!file) {
            return;
        }
        event.preventDefault();
        const reader = new FileReader();
        reader.onload = () => {
            const image = new Image();
            image.onload = () => {
                // Saved as PNG whatever was pasted.
                const canvas = document.createElement('canvas');
                canvas.width = image.naturalWidth;
                canvas.height = image.naturalHeight;
                canvas.getContext('2d')?.drawImage(image, 0, 0);
                this.screenshot = canvas.toDataURL('image/png');
                this.shot.textContent = '';
                const thumb = document.createElement('img');
                thumb.src = this.screenshot;
                this.shot.appendChild(thumb);
                this.update();
            };
            image.src = String(reader.result);
        };
        reader.readAsDataURL(file);
    }

    protected override onAfterAttach(msg: import('@theia/core/shared/@lumino/messaging').Message): void {
        super.onAfterAttach(msg);
        this.doing.focus();
    }

    protected override isValid(): string {
        return this.doing.value.trim() || this.happened.value.trim() || this.screenshot ? '' : 'Write a few words, or paste a screenshot.';
    }

    get value(): Answer | undefined {
        return { doing: this.doing.value, happened: this.happened.value, weight: this.weight, screenshot: this.screenshot };
    }
}

@injectable()
export class FeedbackContribution implements CommandContribution, FrontendApplicationContribution {
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(StatusBar) protected readonly statusBar: StatusBar;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(MissionService) protected readonly missions: MissionService;
    @inject(BoardModel) protected readonly board: BoardModel;

    onStart(): void {
        this.statusBar.setElement('ownstudio.feedback', {
            text: '$(comment) Feedback',
            tooltip: 'Tell what happened: saved on this computer, in OwnStudio/feedback',
            command: FEEDBACK.id,
            alignment: StatusBarAlignment.RIGHT,
            priority: 1000,
        });
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(FEEDBACK, { execute: () => this.ask() });
        registry.registerCommand(FEEDBACK_FOLDER, { execute: () => this.setups.openFeedbackFolder() });
        registry.registerCommand(QUESTIONNAIRE, { execute: () => this.questionnaire() });
    }

    protected async questionnaire(): Promise<void> {
        if (!await this.setups.openQuestionnaire()) {
            this.messages.warn('The questionnaire page is not in this build.');
        }
    }

    async ask(): Promise<void> {
        const dialog = new FeedbackDialog(() => this.setups.openFeedbackFolder(), () => this.questionnaire());
        const answer = await dialog.open();
        if (!answer) {
            return;
        }
        const folder = await this.setups.saveFeedback({ ...answer, from: 'person', context: this.context() });
        this.messages.info(`Thanks: saved in ${folder}`);
    }

    /** What the window knows, for the note's Context. */
    protected context(): Record<string, unknown> {
        const link = this.board.link;
        return {
            setup: this.missions.root?.path.fsPath() ?? 'none open',
            view: this.shell.currentWidget?.title.label ?? this.shell.activeWidget?.title.label ?? '',
            tabs: this.shell.widgets.filter(w => w.isVisible).map(w => w.title.label).filter(Boolean),
            board: link ? JSON.stringify(link) : `${this.board.boards.length} board(s) seen, none linked`,
            window: `${window.innerWidth}x${window.innerHeight}`,
        };
    }
}
