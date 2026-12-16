// SPDX-License-Identifier: LGPL-2.1-only
// K1 (#133, Q365, frame 68): the top of the AI tab, one row per agent: its state in two or three words and one
// button (Install, Sign in, Cancel, Sign in again); everything longer in the hover.
// K2 (#134, Q357): below them, the setup's skills as buttons, two a row: what each covers on hover, a click opens
// its SKILL.md, an edited one marked "edited". K4 (#136, Q372): Add skill…, from a folder or a GitHub address.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common';
import { HoverService } from '@theia/core/lib/browser/hover-service';
import { OpenerService, open } from '@theia/core/lib/browser/opener-service';
import { QuickInputService } from '@theia/core/lib/browser';
import { MessageService } from '@theia/core/lib/common';
import { FileDialogService } from '@theia/filesystem/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { ChatBannerProvider } from '@theia/ai-chat-ui/lib/browser/chat-banner-provider';
import { AGENT_IDS, AgentId } from '../../common/agent-pins.js';
import { AgentInstallService, AgentInstallStatus } from '../../common/agent-install-protocol.js';
import { AgentAuthStatus, agentRow } from '../../common/agent-auth.js';
import { messageNode } from '../message-node.js';
import { ownTechSpinnerSvg } from '../../common/owntech-spinner.js';
import { AgentInstallClientImpl, AgentInstallOffer } from './agents.js';
import { SkillsModel } from './skills-model.js';
import { SetupSkill, skillHover, skillLabel } from '../../common/skills.js';
import { TimelineModel } from '../timeline-model.js';

const LOGO: Record<AgentId, { letter: string; colour: string }> = { claude: { letter: 'C', colour: '#c96f4a' }, codex: { letter: 'O', colour: '#3a7d6b' } };

@injectable()
export class AgentsBanner implements ChatBannerProvider {
    readonly priority = 100;
    @inject(AgentInstallService) protected readonly service: AgentInstallService;
    @inject(AgentInstallClientImpl) protected readonly client: AgentInstallClientImpl;
    @inject(AgentInstallOffer) protected readonly offer: AgentInstallOffer;
    @inject(HoverService) protected readonly hoverService: HoverService;
    @inject(SkillsModel) protected readonly skills: SkillsModel;
    @inject(OpenerService) protected readonly opener: OpenerService;
    @inject(QuickInputService) protected readonly quickInput: QuickInputService;
    @inject(FileDialogService) protected readonly fileDialog: FileDialogService;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(TimelineModel) protected readonly timeline: TimelineModel;
    protected adding = false;
    protected readonly changed = new Emitter<void>();
    readonly onDidChange = this.changed.event;
    protected install: Partial<Record<AgentId, AgentInstallStatus>> = {};
    protected auth: Partial<Record<AgentId, AgentAuthStatus>> = {};
    protected installing = new Set<AgentId>();

    @postConstruct()
    protected init(): void {
        this.client.onDidAuth(status => { this.auth[status.id] = status; this.changed.fire(); });
        this.skills.onDidChange(() => this.changed.fire());
        this.refresh();
        // A login finished in the browser, or expired meanwhile: read it again when the window comes back.
        window.addEventListener('focus', () => this.refresh());
    }

    async refresh(id?: AgentId): Promise<void> {
        await Promise.all((id ? [id] : AGENT_IDS).map(async a => {
            try {
                this.install[a] = await this.service.status(a);
                if (this.install[a]!.installed && this.auth[a]?.state !== 'waiting') {
                    this.auth[a] = await this.service.authStatus(a);
                }
            } catch {
                /* the backend is not there yet: the next focus reads it */
            }
        }));
        this.changed.fire();
    }

    protected async act(id: AgentId, action: 'install' | 'sign-in' | 'cancel'): Promise<void> {
        if (action === 'install') {
            this.installing.add(id);
            this.changed.fire();
            try {
                await this.offer.install(id, this.install[id]?.label ?? id);
            } finally {
                this.installing.delete(id);
            }
        } else if (action === 'sign-in') {
            this.auth[id] = { id, state: 'waiting' };
            this.changed.fire();
            this.auth[id] = await this.service.signIn(id);
        } else {
            await this.service.cancelSignIn(id);
        }
        await this.refresh(id);
    }

    protected hover(target: HTMLElement, text: string): void {
        this.hoverService.requestHover({ content: messageNode(target.ownerDocument, text), target, position: 'left' });
    }

    protected openSkill(skill: SetupSkill): void {
        const folder = this.skills.folder;
        if (folder) {
            void open(this.opener, new URI(`file://${folder}/${skill.path}`));
        }
    }

    /** K4: a folder (the system's dialog) or a GitHub address; a source with several skills asks which. */
    protected async addSkill(): Promise<void> {
        if (this.adding || !this.skills.folder) { return; }
        const how = await this.quickInput.showQuickPick([
            { id: 'folder', label: 'From a folder…', description: 'a folder with a SKILL.md, on this computer' },
            { id: 'github', label: 'From GitHub…', description: 'a repository, or one of its folders' },
        ], { placeholder: 'Add a skill to this setup' });
        let source: string | undefined;
        if (how?.id === 'folder') {
            source = (await this.fileDialog.showOpenDialog({ title: 'Add a skill: its folder', canSelectFolders: true, canSelectFiles: false }))?.path.fsPath();
        } else if (how?.id === 'github') {
            source = await this.quickInput.input({ prompt: 'A GitHub address: the repository, or the folder of one skill',
                placeHolder: 'https://github.com/<owner>/<repository>/tree/main/<folder>' });
        }
        if (!source?.trim()) { return; }
        this.adding = true;
        this.changed.fire();
        try {
            let out = await this.skills.add(source);
            if ('choose' in out) {
                const chosen = await this.quickInput.showQuickPick(out.choose.map(c => ({ id: c.name, label: skillLabel(c.name), description: c.name, detail: c.description })),
                    { placeholder: `${out.choose.length} skills there: which one?` });
                if (!chosen?.id) { return; }
                out = await this.skills.add(source, chosen.id);
            }
            if ('added' in out) {
                await this.timeline.refresh();
                this.messages.info(`Skill ${skillLabel(out.added)} added: one dot on the timeline.${out.licence ? '' : ' It came with no licence file.'}`);
            }
        } catch (error) {
            this.messages.error(`The skill was not added: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            this.adding = false;
            this.changed.fire();
        }
    }

    protected renderSkills(): React.ReactNode {
        const skills = this.skills.skills;
        if (!skills) {
            return undefined;
        }
        return <div className='ownstudio-skills-block'>
            <div className='ownstudio-skills-head'>Skills</div>
            <div className='ownstudio-skills' data-skills>
                {skills.map(s => {
                    const hover = skillHover(s);
                    return <button key={s.name} className={'ownstudio-skill' + (s.edited ? ' ownstudio-skill-edited' : '') + (s.problem ? ' ownstudio-warn' : '')}
                        data-skill={s.name} data-skill-edited={s.edited ? 'true' : undefined} data-hover={hover}
                        onMouseEnter={e => this.hover(e.currentTarget, hover)} onClick={() => this.openSkill(s)}>
                        {skillLabel(s.name)}{s.edited && <span className='ownstudio-skill-mark'>edited</span>}</button>;
                })}
                <button className='ownstudio-skill ownstudio-skill-add' data-skill-add disabled={this.adding}
                    onClick={() => void this.addSkill()}>{this.adding ? 'Adding…' : 'Add skill…'}</button>
            </div>
        </div>;
    }

    renderBanner(): React.ReactNode {
        if (!AGENT_IDS.some(id => this.install[id])) {
            return undefined;
        }
        return <div className='ownstudio-agents' data-agents>
            {AGENT_IDS.filter(id => this.install[id]).map(id => {
                const i = this.install[id]!;
                const row = agentRow(id, { installed: i.installed, supported: i.supported, installing: this.installing.has(id) }, this.auth[id]);
                const url = this.auth[id]?.state === 'waiting' ? this.auth[id]?.url : undefined;
                return <div key={id} className={`ownstudio-agent ownstudio-agent-${row.state}`} data-agent={id} data-agent-state={row.state}
                    data-hover={row.hover} onMouseEnter={e => this.hover(e.currentTarget, row.hover)}>
                    <span className='ownstudio-agent-logo' style={{ background: LOGO[id].colour }}>{LOGO[id].letter}</span>
                    <span className='ownstudio-agent-name'>{i.label}
                        <small data-agent-line>{(row.state === 'waiting' || row.state === 'installing')
                            && <span className='ownstudio-agent-wait' dangerouslySetInnerHTML={{ __html: ownTechSpinnerSvg() }} />}{row.line}
                            {url && <a href={url} target='_blank' rel='noreferrer' data-agent-page> Open the page again</a>}</small></span>
                    {row.button && <button className={`theia-button ${row.button.action === 'cancel' ? 'secondary' : ''} ownstudio-agent-button`}
                        data-agent-action={row.button.action} onClick={() => this.act(id, row.button!.action)}>{row.button.label}</button>}
                </div>;
            })}
            {this.renderSkills()}
        </div>;
    }
}
