// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b (frames 31, 45–57; Luiz's review of 2026-12-13): one Setup settings window, sections on the left
// (Libraries, Updates, Sharing, People), each a few rows with a switch or one button, the details on hover.
// L1 fills Libraries: Core's offered libraries with their line from library.json, a switch each (one timeline
// dot), the pin on hover (ⓘ), Show its code in ⋯, and Add a library by its GitHub address (ADR 0038, Q345, Q351).
// L2 fills Updates (frame 47): OwnTech Core and the libraries, one line each with one button, the commits on hover;
// never applied by themselves; a Core update that conflicts opens Theia's three-way merge editor on a separate copy.
// L3 fills Sharing (frames 45, 57): Private/Public, What is it?, Invite… (private), one Share button; sign-in to
// GitHub is asked only then.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ApplicationShell, OpenerService, WidgetManager, codicon, open } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { Message } from '@theia/core/shared/@lumino/messaging';
import { CommandContribution, CommandRegistry, MessageService } from '@theia/core/lib/common';
import URI from '@theia/core/lib/common/uri';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { LibraryRow, Person, SetupService, SharingStatus } from '../common/setup-protocol.js';
import { avatarColour, peopleLine, personLabel } from '../common/gallery.js';
import { initial, libraryChip, libraryPinHover, proposalChip, settingsSections, SettingsSection, SHARED_WHAT } from '../common/setup-settings.js';
import { ClipboardService } from '@theia/core/lib/browser/clipboard-service';
import { EditorManager } from '@theia/editor/lib/browser';
import { GitHubSignIn } from './github-sign-in.js';
import { OPEN_TIMELINE_PREVIEW } from './timeline-widget.js';
import { colleagueLine, coreLine, getThemSaid, librariesLine, UpdatesLine } from '../common/updates.js';
import { TimelineModel } from './timeline-model.js';
import { SkillsModel } from './ai/skills-model.js';
import { skillLabel, skillsLine } from '../common/skills.js';
import { UpdatesModel } from './updates-model.js';
import { fileUri } from '../common/file-uri.js';

export const SETUP_SETTINGS_WIDGET_ID = 'ownstudio.setupSettings';
export const SETUP_SETTINGS_COMMAND = { id: 'ownstudio.setup.settings', label: 'Settings…', category: 'Setup' };

@injectable()
export class SetupSettingsWidget extends ReactWidget {
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(OpenerService) protected readonly opener: OpenerService;
    @inject(TimelineModel) protected readonly timeline: TimelineModel;
    @inject(UpdatesModel) protected readonly updates: UpdatesModel;
    @inject(SkillsModel) protected readonly skills: SkillsModel;
    @inject(CommandRegistry) protected readonly commands: CommandRegistry;
    @inject(GitHubSignIn) protected readonly signIn: GitHubSignIn;
    @inject(ClipboardService) protected readonly clipboard: ClipboardService;
    @inject(EditorManager) protected readonly editors: EditorManager;
    @inject(MessageService) protected readonly messages: MessageService;
    protected sharing: SharingStatus | undefined;
    /** The choices on screen until Share (frame 57): who can see it, what it is. */
    protected visibility: 'public' | 'private' | undefined;
    protected what: string | undefined;
    protected invitedList: { login: string; accepted: boolean }[] = [];
    protected inviting = false;
    protected inviteNames = '';
    protected shareSaid: { text: string; tone?: 'warn' } | undefined;
    /** What the last Update said (one dot, a lane on the side). */
    protected updateSaid: { line: 'core' | 'libraries' | 'colleague' | 'skills'; text: string; tone?: 'warn' } | undefined;
    /** L5: what the last Get them took, for "got 3 dots just now". */
    protected colleagueGot: { count: number; at: number } | undefined;

    /** Settings › People (frame 56): the list at once, the counts once the gallery was read. */
    protected peopleList: Person[] | undefined;
    protected followName = '';
    protected peopleSaid: { text: string; tone?: 'warn' } | undefined;

    section: SettingsSection = 'libraries';
    protected folder: string | undefined;
    protected rows: LibraryRow[] | undefined;
    /** What a row's last action said: a refusal (Q351) or a failure. */
    protected said: { name: string; text: string; file?: string; line?: number; ok?: boolean } | undefined;
    protected busy: string | undefined;
    protected menu: string | undefined;
    protected adding = false;
    protected address = '';
    protected addProblem: string | undefined;
    /** An older answer arriving after a newer one is dropped. */
    protected asked = 0;

    @postConstruct()
    protected init(): void {
        this.id = SETUP_SETTINGS_WIDGET_ID;
        this.title.label = 'Setup settings';
        this.title.caption = 'Libraries, updates, sharing and people of this setup';
        this.title.iconClass = codicon('settings-gear');
        this.title.closable = true;
        this.addClass('ownstudio-settings');
        this.node.tabIndex = 0;
        this.toDispose.push(this.workspace.onWorkspaceChanged(() => void this.reload()));
        this.toDispose.push(this.timeline.onDidChange(() => void this.reload(false)));
        this.toDispose.push(this.updates.onDidChange(() => this.update()));
        this.toDispose.push(this.skills.onDidChange(() => this.update()));
        this.toDispose.push(this.signIn.onDidChange(() => this.update()));
        const close = (e: MouseEvent) => {
            if (this.menu && !(e.target as HTMLElement).closest?.('[data-library-menu]')) { this.menu = undefined; this.update(); }
        };
        this.node.addEventListener('mousedown', close);
        void this.reload();
    }

    protected override onActivateRequest(): void {
        this.node.focus();
    }

    protected override onAfterShow(msg: Message): void {
        super.onAfterShow(msg);
        this.updates.viewing = this.section === 'updates';
    }

    protected override onAfterHide(msg: Message): void {
        super.onAfterHide(msg);
        this.updates.viewing = false;
    }

    override dispose(): void {
        this.updates.viewing = false;
        super.dispose();
    }

    showSection(section: SettingsSection): void {
        this.section = section;
        this.updates.viewing = section === 'updates' && this.isVisible;
        if (section === 'updates') { void this.updates.seen(); }
        if (section === 'sharing') { void this.readSharing(); }
        if (section === 'people') { void this.readPeople(); }
        this.update();
    }

    /** Reads the rows at once from what is on disk, then again with OwnStudio's library cache filled (lines, headers). */
    async reload(fetch = true): Promise<void> {
        const roots = await this.workspace.roots;
        const folder = roots[0]?.resource.path.fsPath();
        this.folder = folder && await this.setups.isSetup(folder) ? folder : undefined;
        const asked = ++this.asked;
        if (!this.folder) {
            this.rows = undefined;
            this.update();
            return;
        }
        for (const withFetch of fetch ? [false, true] : [false]) {
            try {
                const rows = await this.setups.libraries(this.folder, withFetch);
                if (asked !== this.asked) { return; }
                this.rows = rows;
            } catch (error) {
                if (asked !== this.asked) { return; }
                this.said = { name: '', text: `The libraries could not be read: ${error instanceof Error ? error.message : error}` };
            }
            this.update();
        }
        // Q343: a pull request still open is asked about when Settings opens; its chip follows.
        if (fetch && this.rows?.some(r => r.proposal?.state === 'open')) {
            try {
                await this.setups.proposals(this.folder);
                const rows = await this.setups.libraries(this.folder, false);
                if (asked === this.asked) { this.rows = rows; this.update(); }
            } catch { /* offline: the chip says what was known */ }
        }
    }

    protected async toggle(row: LibraryRow): Promise<void> {
        if (!this.folder || this.busy) { return; }
        this.said = undefined;
        if (row.enabled && row.used_by) {
            this.said = { name: row.name, text: `${row.used_by.file.replace(/^src\//, '')} uses it, line ${row.used_by.line}`, ...row.used_by };
            this.update();
            return;
        }
        await this.act(row.name, () => this.setups.setLibrary(this.folder!, row.name, !row.enabled));
    }

    protected async act(name: string, action: () => Promise<unknown>): Promise<void> {
        this.busy = name;
        this.menu = undefined;
        this.update();
        try {
            await action();
        } catch (error) {
            const text = error instanceof Error ? error.message : String(error);
            const m = /^(.+) uses it, line (\d+)$/.exec(text);
            this.said = { name, text, ...(m ? { file: `src/${m[1]}`, line: Number(m[2]) } : {}) };
        } finally {
            this.busy = undefined;
        }
        await this.timeline.refresh();
        await this.reload(false);
    }

    /** L6: the one-line form open under a row: Done editing's line, or Propose's title. */
    protected form: { name: string; kind: 'done' | 'propose'; text: string } | undefined;

    protected async editLibrary(row: LibraryRow): Promise<void> {
        if (!this.folder || this.busy) { return; }
        this.said = undefined;
        let opened: string | null = null;
        await this.act(row.name, async () => {
            opened = (await this.setups.editLibrary(this.folder!, row.name)).open;
            this.said = { name: row.name, text: `A copy to change, in libs/${row.name}. When it does what you want, ⋯ › Done editing.`, ok: true };
        });
        if (opened) { void open(this.opener, fileUri(opened)); }
    }

    protected async openForm(row: LibraryRow, kind: 'done' | 'propose'): Promise<void> {
        this.menu = undefined;
        this.said = undefined;
        this.form = { name: row.name, kind, text: '' };
        this.update();
        if (kind === 'propose' && this.folder) {
            const title = await this.setups.proposalTitle(this.folder, row.name).catch(() => '');
            if (this.form?.name === row.name && this.form.kind === 'propose' && !this.form.text) { this.form.text = title; this.update(); }
        }
    }

    protected async submitForm(): Promise<void> {
        const form = this.form;
        if (!form || !this.folder) { return; }
        const text = form.text.trim();
        if (form.kind === 'done') {
            await this.act(form.name, async () => {
                const out = await this.setups.doneEditing(this.folder!, form.name, text);
                this.form = undefined;
                this.said = { name: form.name, text: `Kept: the setup builds ${form.name} at ${out.commit.slice(0, 7)}. Share pushes it to your fork.`, ok: true };
            });
            return;
        }
        this.busy = form.name;
        this.update();
        try {
            if (!await this.signIn.ensure('to propose your change')) { return; }
            const pr = await this.setups.proposeLibrary(this.folder, form.name, text);
            this.form = undefined;
            this.said = { name: form.name, text: `Proposed to OwnTech: pull request #${pr.number}.`, ok: true };
            // The copy in libs/ is gone (the setup uses the fork now): its editors close.
            const gone = `${this.folder}/libs/${form.name}/`;
            for (const editor of this.editors.all) {
                if (editor.editor.uri.path.fsPath().startsWith(gone)) { editor.close(); }
            }
        } catch (error) {
            this.said = { name: form.name, text: error instanceof Error ? error.message : String(error) };
        } finally {
            this.busy = undefined;
        }
        await this.timeline.refresh();
        await this.reload();
    }

    protected async add(): Promise<void> {
        if (!this.folder || !this.address.trim()) { return; }
        this.addProblem = undefined;
        this.busy = 'add';
        this.update();
        try {
            await this.setups.addLibrary(this.folder, this.address.trim());
            this.adding = false;
            this.address = '';
        } catch (error) {
            this.addProblem = error instanceof Error ? error.message : String(error);
        } finally {
            this.busy = undefined;
        }
        await this.timeline.refresh();
        await this.reload();
    }

    protected openAt(file: string, line: number): void {
        if (!this.folder) { return; }
        void open(this.opener, fileUri(this.folder, `${file}`),
            { selection: { start: { line: line - 1, character: 0 }, end: { line: line - 1, character: 0 } }, mode: 'activate' });
    }

    protected render(): React.ReactNode {
        return <div className='ownstudio-settings-window'>
            <div className='ownstudio-settings-sections'>
                {settingsSections.map(s => <div key={s.id} data-settings-section={s.id}
                    className={'ownstudio-settings-section' + (s.id === this.section ? ' ownstudio-selected' : '')}
                    onClick={() => this.showSection(s.id)}>
                    <span className={codicon(s.icon)} />{s.label}
                    {s.id === 'updates' && this.updates.news && <span className='ownstudio-news-dot' data-updates-dot title='Something new' />}
                </div>)}
            </div>
            <div className='ownstudio-settings-body' data-settings-body={this.section}>
                {this.section === 'libraries' ? this.renderLibraries() : this.section === 'updates' ? this.renderUpdates()
                    : this.section === 'sharing' ? this.renderSharing() : this.section === 'people' ? this.renderPeople() : this.renderLater()}
            </div>
        </div>;
    }

    protected async updateAction(line: 'core' | 'libraries', action: () => Promise<string | undefined>): Promise<void> {
        if (!this.folder || this.busy) { return; }
        this.busy = line;
        this.updateSaid = undefined;
        this.update();
        try {
            const text = await action();
            if (text) { this.updateSaid = { line, text }; }
        } catch (error) {
            this.updateSaid = { line, text: error instanceof Error ? error.message : String(error), tone: 'warn' };
        } finally {
            this.busy = undefined;
        }
        await this.updates.read();
        await this.timeline.refresh();
        await this.reload(false);
    }

    protected coreAction(action: UpdatesLine['action']): Promise<void> {
        const folder = this.folder!;
        switch (action) {
            case 'look': return this.updateAction('core', async () => { await this.updates.check(); return undefined; });
            case 'update': return this.updateAction('core', async () => {
                const r = await this.setups.applyCoreUpdate(folder);
                return r.result === 'updated' ? 'Updated: one dot on the timeline.'
                    : r.result === 'side' ? `Your changes touch the same files, so it was merged on the side: lane ${r.branch} on the timeline, to switch to when you want.`
                        : undefined;
            });
            case 'resolve': return this.updateAction('core', async () => {
                const r = await this.setups.resolveCoreUpdate(folder);
                await this.openMergeEditors(r);
                return 'A separate copy holds the merge: resolve each file in the merge editor, save it, then Finish merge. Your setup is untouched meanwhile.';
            });
            case 'finish': return this.updateAction('core', async () => {
                const r = await this.setups.finishCoreUpdate(folder);
                return `Merged on the side: lane ${r.branch} on the timeline, to switch to when you want.`;
            });
        }
    }

    protected async openMergeEditors(r: { path: string; versions: Record<string, { base: string; mine: string; core: string }> }): Promise<void> {
        for (const [file, v] of Object.entries(r.versions)) {
            await this.commands.executeCommand('_open.mergeEditor', {
                base: fileUri(v.base).toString(),
                input1: { uri: fileUri(v.mine).toString(), title: 'Yours', description: file },
                input2: { uri: fileUri(v.core).toString(), title: 'OwnTech Core', description: file },
                output: fileUri(r.path, `${file}`).toString(),
            });
        }
    }

    /** L5 (Q335, Q340–Q342): Get them; the timeline after it says the rest (frames 50–54). */
    protected async getThem(): Promise<void> {
        if (!this.folder || this.busy) { return; }
        this.updateSaid = undefined;
        this.busy = 'colleague';
        this.update();
        try {
            const r = await this.setups.getThem(this.folder);
            this.colleagueGot = { count: r.got, at: Date.now() };
            await this.timeline.refresh();
            const said = getThemSaid(r);
            void this.messages.info(said.text, ...said.actions).then(async chosen => {
                if (chosen === 'Back to where I was' && r.back) {
                    await this.timeline.restore(r.back);
                } else if (chosen?.startsWith('Show ')) {
                    await this.timeline.select(r.last.commit);
                    await this.commands.executeCommand(OPEN_TIMELINE_PREVIEW);
                } else if (chosen === 'Hide the old ones' && r.before) {
                    await this.timeline.hideLane(r.before, true);
                }
            });
        } catch (error) {
            this.updateSaid = { line: 'colleague', text: error instanceof Error ? error.message : String(error), tone: 'warn' };
        } finally {
            this.busy = undefined;
            await this.updates.check();
            this.update();
        }
    }

    protected renderColleague(): React.ReactNode {
        const c = this.updates.status?.colleague;
        if (!c) { return undefined; }
        const line = colleagueLine(c, Date.now(), this.colleagueGot);
        const label = { get: 'Get them', look: 'Look for updates', retry: 'Try again' }[line.action];
        return <div className='ownstudio-settings-row' data-updates-line='colleague' data-colleague={c.login}>
            <span className='ownstudio-avatar' style={{ background: avatarColour(c.login) }}>{initial(c.login)}</span>
            <div className='ownstudio-settings-row-text'>
                <div className='ownstudio-settings-row-name'>{line.name}</div>
                <div className={'ownstudio-settings-row-line' + (line.tone === 'warn' ? ' ownstudio-warn' : '')} data-updates-sub='colleague'>{line.sub}</div>
                {this.updateSaid?.line === 'colleague' && <div className='ownstudio-settings-said' data-updates-said='colleague'>{this.updateSaid.text}</div>}
            </div>
            <button className={'theia-button' + (line.action === 'get' ? '' : ' secondary')} data-updates-action={`colleague:${line.action}`}
                disabled={!!this.busy || (this.updates.checking && line.action !== 'get')}
                onClick={() => line.action === 'get' ? void this.getThem() : void this.updates.check()}>
                {this.busy === 'colleague' ? 'Getting…' : this.updates.checking && line.action !== 'get' ? 'Looking…' : label}</button>
        </div>;
    }

    protected renderUpdates(): React.ReactNode {
        if (!this.folder) {
            return <div className='ownstudio-muted'>Open a setup to see its updates.</div>;
        }
        const status = this.updates.status;
        const now = Date.now();
        const core = coreLine(status, now);
        const libs = librariesLine(status);
        const label = (a: UpdatesLine['action']) => ({ look: 'Look for updates', update: 'Update', resolve: 'Resolve…', finish: 'Finish merge' })[a];
        const checking = this.updates.checking;
        const row = (id: 'core' | 'libraries', name: string, line: UpdatesLine, act: () => void, extra?: React.ReactNode) =>
            <div className='ownstudio-settings-row' data-updates-line={id}>
                <div className='ownstudio-settings-row-text'>
                    <div className='ownstudio-settings-row-name'>{name}
                        {line.hover && <span className={codicon('info') + ' ownstudio-settings-info'} data-updates-hover={id} title={line.hover} />}
                    </div>
                    <div className={'ownstudio-settings-row-line' + (line.tone === 'warn' ? ' ownstudio-warn' : '')} data-updates-sub={id}>{line.sub}</div>
                    {this.updateSaid?.line === id && <div className={'ownstudio-settings-said' + (this.updateSaid.tone ? '' : ' ownstudio-ok')} data-updates-said={id}>{this.updateSaid.text}</div>}
                </div>
                {extra}
                <button className={'theia-button' + (line.action === 'look' ? ' secondary' : '')} data-updates-action={`${id}:${line.action}`}
                    disabled={!!this.busy || (checking && line.action === 'look')} onClick={act}>
                    {this.busy === id ? 'Working…' : checking && line.action === 'look' ? 'Looking…' : label(line.action)}</button>
            </div>;
        return <>
            {row('core', 'OwnTech Core', core, () => void this.coreAction(core.action),
                core.action === 'finish' ? <>
                    <button className='theia-button secondary' data-updates-action='core:files' disabled={!!this.busy}
                        onClick={() => status?.resolving && void this.openMergeEditors(status.resolving)}>Show the files</button>
                    <button className='theia-button secondary' data-updates-action='core:abort' disabled={!!this.busy}
                        onClick={() => void this.updateAction('core', async () => { await this.setups.abortCoreUpdate(this.folder!); return 'Aborted: the separate copy is gone, your setup is as it was.'; })}>Abort</button>
                </> : undefined)}
            {row('libraries', 'Libraries', libs, () => libs.action === 'look'
                ? void this.updateAction('libraries', async () => { await this.updates.check(); return undefined; })
                : void this.updateAction('libraries', async () => {
                    const r = await this.setups.updateLibraries(this.folder!);
                    return `Updated: ${r.moved.join(', ')}. One dot on the timeline.`;
                }))}
            {this.renderSkillsUpdate()}
            {this.renderColleague()}
            <div className='ownstudio-muted ownstudio-settings-note'>Never installed by itself. Each update is one dot on the timeline{
                this.updates.status?.colleague ? '; Get them never changes your work' : ''}.</div>
        </>;
    }

    /** K2 (Q355): the board's newer skills; an edited skill is never replaced, only named in the hover. */
    protected renderSkillsUpdate(): React.ReactNode {
        if (!this.skills.skills?.length) { return undefined; }
        const line = skillsLine(this.skills.skills);
        const apply = async () => {
            if (this.busy) { return; }
            this.busy = 'skills';
            this.updateSaid = undefined;
            this.update();
            try {
                const r = await this.skills.update();
                this.updateSaid = { line: 'skills', text: `Updated: ${r.moved.map(skillLabel).join(', ')}. One dot on the timeline.` };
            } catch (error) {
                this.updateSaid = { line: 'skills', text: error instanceof Error ? error.message : String(error), tone: 'warn' };
            } finally {
                this.busy = undefined;
            }
            await this.timeline.refresh();
            this.update();
        };
        return <div className='ownstudio-settings-row' data-updates-line='skills'>
            <div className='ownstudio-settings-row-text'>
                <div className='ownstudio-settings-row-name'>Skills
                    {line.hover && <span className={codicon('info') + ' ownstudio-settings-info'} data-updates-hover='skills' title={line.hover} />}
                </div>
                <div className='ownstudio-settings-row-line' data-updates-sub='skills'>{line.sub}</div>
                {this.updateSaid?.line === 'skills' && <div className={'ownstudio-settings-said' + (this.updateSaid.tone ? '' : ' ownstudio-ok')}
                    data-updates-said='skills'>{this.updateSaid.text}</div>}
            </div>
            {line.update && <button className='theia-button' data-updates-action='skills:update' disabled={!!this.busy} onClick={() => void apply()}>
                {this.busy === 'skills' ? 'Working…' : 'Update'}</button>}
        </div>;
    }

    protected async readSharing(): Promise<void> {
        if (!this.folder) { return; }
        try {
            this.sharing = await this.setups.sharingStatus(this.folder);
            this.visibility ??= this.sharing.visibility;
            this.what ??= this.sharing.what;
            this.update();
            if (this.sharing.shared?.visibility === 'private' && this.sharing.signed_in) {
                this.invitedList = await this.setups.invited(this.folder);
                this.update();
            }
        } catch (error) {
            this.shareSaid = { text: error instanceof Error ? error.message : String(error), tone: 'warn' };
            this.update();
        }
    }

    /** Runs an action that needs GitHub: asks for the sign-in first when there is none (Q349). */
    protected async withGitHub(reason: string, busy: string, action: () => Promise<string | undefined>): Promise<void> {
        if (!this.folder || this.busy) { return; }
        this.shareSaid = undefined;
        this.busy = busy;
        this.update();
        try {
            if (!await this.signIn.ensure(reason)) { return; }
            const text = await action();
            if (text) { this.shareSaid = { text }; }
        } catch (error) {
            this.shareSaid = { text: error instanceof Error ? error.message : String(error), tone: 'warn' };
        } finally {
            this.busy = undefined;
            await this.readSharing();
            await this.timeline.refresh();
        }
    }

    protected renderSharing(): React.ReactNode {
        if (!this.folder) {
            return <div className='ownstudio-muted'>Open a setup to share it.</div>;
        }
        const st = this.sharing;
        if (!st) {
            return <div className='ownstudio-muted'>Reading…</div>;
        }
        const visibility = this.visibility ?? st.visibility;
        const isPublic = visibility === 'public';
        const login = this.signIn.login ?? st.login;
        const what = this.what ?? st.what;
        return <>
            {this.signIn.render()}
            <div className='ownstudio-settings-row' data-sharing-row='visibility'>
                <div className='ownstudio-settings-row-text'>
                    <div className='ownstudio-settings-row-name'>Who can see it
                        <span className={codicon('info') + ' ownstudio-settings-info'} data-sharing-hover title={SHARED_WHAT} /></div>
                    {isPublic && <div className='ownstudio-settings-row-line' data-sharing-public-note>Public is your fork of OwnTech's Core: anyone can see it.</div>}
                </div>
                <span className='ownstudio-switch-labels'>
                    <span className={isPublic ? 'ownstudio-dim' : ''}>Private</span>
                    <button className={'ownstudio-toggle' + (isPublic ? ' ownstudio-on' : '')} role='switch' aria-checked={isPublic} data-sharing-visibility={visibility}
                        disabled={!!this.busy} onClick={() => { this.visibility = isPublic ? 'private' : 'public'; this.update(); }}><span /></button>
                    <span className={isPublic ? '' : 'ownstudio-dim'}>Public</span>
                </span>
            </div>
            <div className='ownstudio-settings-row' data-sharing-row='what'>
                <div className='ownstudio-settings-row-text'>
                    <div className='ownstudio-settings-row-name'>What is it?</div>
                    <div className='ownstudio-settings-row-line'>{st.what_from_milestone && what === st.what && what ? 'from your last milestone; ' : ''}shown on the card</div>
                </div>
                <input className='theia-input ownstudio-sharing-what' data-sharing-what value={what} placeholder='One line, e.g. Buck at 12 V, PI tuned'
                    onChange={e => { this.what = e.currentTarget.value; this.update(); }} />
            </div>
            {!isPublic && <div className='ownstudio-settings-row' data-sharing-row='invited'>
                <div className='ownstudio-settings-row-text'>
                    <div className='ownstudio-settings-row-name'>Invited</div>
                    <div className='ownstudio-settings-row-line'>{st.shared?.visibility === 'private' ? 'only they see it in their gallery' : 'after the first Share'}</div>
                </div>
                <span className='ownstudio-avatars' data-sharing-invited={this.invitedList.map(i => i.login).join(',')}>
                    {this.invitedList.map(i => <span key={i.login} className={'ownstudio-avatar' + (i.accepted ? '' : ' ownstudio-pending')}
                        title={`${i.login}${i.accepted ? '' : ': invited, not accepted yet'}`}>{initial(i.login)}</span>)}
                </span>
                {this.inviting
                    ? <form className='ownstudio-invite-form' onSubmit={e => {
                        e.preventDefault();
                        const names = this.inviteNames.split(/[,\s]+/).filter(Boolean);
                        void this.withGitHub('to invite', 'invite', async () => {
                            const r = await this.setups.invite(this.folder!, names);
                            this.invitedList = r.invited;
                            this.inviting = false;
                            this.inviteNames = '';
                            return `Invited: ${names.join(', ')}.`;
                        });
                    }}>
                        <input className='theia-input' autoFocus data-sharing-invite-names placeholder='GitHub names' value={this.inviteNames}
                            onChange={e => { this.inviteNames = e.currentTarget.value; this.update(); }} />
                        <button type='submit' className='theia-button' data-sharing-invite-confirm disabled={!!this.busy}>Invite</button>
                    </form>
                    : <button className='theia-button secondary' data-sharing-invite disabled={!!this.busy || st.shared?.visibility !== 'private'}
                        title={st.shared?.visibility === 'private' ? 'Invite by GitHub names' : 'Share it as Private first'}
                        onClick={() => { this.inviting = true; this.update(); }}>Invite…</button>}
            </div>}
            {st.unpublished.map(u => <div key={u.name} className='ownstudio-settings-row' data-sharing-unpublished={u.name}>
                <div className='ownstudio-settings-row-text'>
                    <div className='ownstudio-settings-row-name'>{u.name}</div>
                    <div className='ownstudio-settings-row-line ownstudio-warn'>your change to it is on no remote yet: it goes to your fork of it first</div>
                </div>
                <button className='theia-button' data-sharing-publish={u.name} disabled={!!this.busy}
                    onClick={() => void this.withGitHub('to push your library', `publish:${u.name}`, async () => {
                        const r = await this.setups.publishLibrary(this.folder!, u.name);
                        return `${r.name} is on your fork (${r.url.replace(/^https:\/\//, '').replace(/\.git$/, '')}); the setup uses it from there.`;
                    })}>Push to your fork</button>
            </div>)}
            <div className='ownstudio-settings-row' data-sharing-row='share'>
                <div className='ownstudio-settings-row-text'>
                    <div className='ownstudio-settings-row-name'>{st.branch ?? 'an older dot'}</div>
                    <div className='ownstudio-settings-row-line' data-sharing-account>{login ? `signed in as ${login}` : 'Share asks you to sign in to GitHub'}</div>
                    {this.shareSaid && <div className={'ownstudio-settings-said' + (this.shareSaid.tone ? '' : ' ownstudio-ok')} data-sharing-said>{this.shareSaid.text}</div>}
                </div>
                <button className='theia-button' data-sharing-share disabled={!!this.busy || !st.branch || !!st.unpublished.length || !what.trim()}
                    onClick={() => void this.withGitHub('to share', 'share', async () => {
                        const r = await this.setups.share(this.folder!, visibility, what);
                        return `Shared${r.visibility === 'private' ? ' privately' : ''}.`;
                    })}>{this.busy === 'share' ? 'Sharing…' : 'Share'}</button>
            </div>
            {st.shared && <div className='ownstudio-sharing-link' data-sharing-link={st.shared.url}>
                After Share: <a href='#' onClick={e => { e.preventDefault(); void open(this.opener, new URI(st.shared!.url)); }}>{st.shared.url.replace(/^https:\/\//, '')}</a>
                <button className='theia-button secondary' data-sharing-copy onClick={() => void this.clipboard.writeText(st.shared!.url)}>
                    <span className={codicon('copy')} /> Copy</button>
            </div>}
            {login && <div className='ownstudio-muted ownstudio-settings-note'>
                <a href='#' data-sign-out onClick={e => { e.preventDefault(); void this.signIn.signOut().then(() => this.readSharing()); }}>Sign out of GitHub</a></div>}
        </>;
    }

    protected async readPeople(counts = true): Promise<void> {
        try {
            const list = await this.setups.people();
            const known = new Map((this.peopleList ?? []).map(p => [p.login.toLowerCase(), p.shared]));
            this.peopleList = list.map(p => ({ ...p, shared: known.get(p.login.toLowerCase()) }));
            this.update();
            if (counts) {
                const g = await this.setups.gallery();
                this.peopleList = g.people;
                this.update();
            }
        } catch (error) {
            this.peopleSaid = { text: error instanceof Error ? error.message : String(error), tone: 'warn' };
            this.update();
        }
    }

    protected async follow(): Promise<void> {
        const name = this.followName.trim();
        if (!name || this.busy) { return; }
        this.busy = 'follow';
        this.peopleSaid = undefined;
        this.update();
        try {
            if (!await this.signIn.ensure('to follow someone')) { return; }      // Q349: asked here the first time
            await this.setups.follow(name);
            this.followName = '';
            this.peopleSaid = { text: `Following ${name}: their shared setups are in File → Open from GitHub…` };
        } catch (error) {
            this.peopleSaid = { text: error instanceof Error ? error.message : String(error), tone: 'warn' };
        } finally {
            this.busy = undefined;
            await this.readPeople();
        }
    }

    protected async stopFollowing(login: string): Promise<void> {
        this.menu = undefined;
        try {
            this.peopleList = (await this.setups.unfollow(login)).map(p => ({ ...p, shared: this.peopleList?.find(q => q.login === p.login)?.shared }));
            this.peopleSaid = { text: `No longer following ${login}.` };
        } catch (error) {
            this.peopleSaid = { text: error instanceof Error ? error.message : String(error), tone: 'warn' };
        }
        this.update();
    }

    protected renderPeople(): React.ReactNode {
        const list = this.peopleList;
        if (!list) {
            return <div className='ownstudio-muted'>Reading…</div>;
        }
        return <>
            {this.signIn.render()}
            {list.map(p => <div key={p.login} className='ownstudio-settings-row' data-people-row={p.login}>
                <span className='ownstudio-avatar' style={{ background: avatarColour(p.login) }}>{p.fixed ? 'O' : initial(p.login)}</span>
                <div className='ownstudio-settings-row-text'>
                    <div className='ownstudio-settings-row-name'>{personLabel(p.login)}</div>
                    <div className='ownstudio-settings-row-line' data-people-shared={p.shared ?? ''}>{peopleLine(p)}</div>
                </div>
                {p.fixed
                    ? <span className='ownstudio-chip' data-people-fixed>always followed</span>
                    : <span className='ownstudio-settings-menu-anchor' data-library-menu={`people:${p.login}`}>
                        <span className={codicon('ellipsis') + ' ownstudio-settings-more'} data-people-menu={p.login}
                            onClick={() => { this.menu = this.menu === `people:${p.login}` ? undefined : `people:${p.login}`; this.update(); }} />
                        {this.menu === `people:${p.login}` && <div className='ownstudio-settings-menu'>
                            <div data-people-stop={p.login} onClick={() => void this.stopFollowing(p.login)}>Stop following</div>
                        </div>}
                    </span>}
            </div>)}
            <form className='ownstudio-people-follow' onSubmit={e => { e.preventDefault(); void this.follow(); }}>
                <input className='theia-input' data-people-name placeholder='GitHub name' value={this.followName}
                    onChange={e => { this.followName = e.currentTarget.value; this.update(); }} />
                <button type='submit' className='theia-button' data-people-follow disabled={!!this.busy || !this.followName.trim()}>
                    {this.busy === 'follow' ? 'Following…' : 'Follow'}</button>
            </form>
            {this.peopleSaid && <div className={'ownstudio-settings-said' + (this.peopleSaid.tone ? '' : ' ownstudio-ok')} data-people-said>{this.peopleSaid.text}</div>}
            <div className='ownstudio-muted ownstudio-settings-note'>Their shared setups are in File → Open from GitHub…, OwnTech's examples among them.</div>
        </>;
    }

    protected renderLater(): React.ReactNode {
        const s = settingsSections.find(x => x.id === this.section)!;
        return <div className='ownstudio-muted ownstudio-settings-later' data-settings-later>
            <span className={codicon(s.icon)} /> {s.label}: {s.comes}
        </div>;
    }

    protected renderLibraries(): React.ReactNode {
        if (!this.folder) {
            return <div className='ownstudio-muted'>Open a setup to choose its libraries.</div>;
        }
        if (!this.rows) {
            return <div className='ownstudio-muted'>Reading the libraries…</div>;
        }
        return <>
            {this.signIn.render()}
            {this.rows.map(row => this.renderRow(row))}
            {this.said && !this.said.name && <div className='ownstudio-settings-said' data-library-said>{this.said.text}</div>}
            <div className='ownstudio-settings-add'>
                {this.adding
                    ? <form data-library-add-form onSubmit={e => { e.preventDefault(); void this.add(); }}>
                        <input className='theia-input' autoFocus placeholder='https://github.com/owner/library' value={this.address}
                            data-library-address onChange={e => { this.address = e.currentTarget.value; this.update(); }} />
                        <button type='submit' className='theia-button' data-library-add-confirm disabled={this.busy === 'add'}>
                            {this.busy === 'add' ? 'Adding…' : 'Add'}</button>
                        <button type='button' className='theia-button secondary' onClick={() => { this.adding = false; this.addProblem = undefined; this.update(); }}>Cancel</button>
                        {this.addProblem && <div className='ownstudio-settings-said' data-library-add-problem>{this.addProblem}</div>}
                    </form>
                    : <button className='theia-button secondary' data-library-add onClick={() => { this.adding = true; this.update(); }}>
                        <span className={codicon('add')} /> Add a library</button>}
            </div>
        </>;
    }

    protected renderRow(row: LibraryRow): React.ReactNode {
        const chip = libraryChip(row);
        const locked = row.enabled && !!row.used_by;
        const said = this.said?.name === row.name ? this.said : undefined;
        const proposal = proposalChip(row.proposal);
        const form = this.form?.name === row.name ? this.form : undefined;
        const canEdit = row.enabled && !row.edited && !!row.pin && row.url.startsWith('https://');
        const canPropose = (!!row.edited && row.edited.unpublished) || (!!row.fork && row.proposal?.state !== 'open');
        return <div key={row.name} className='ownstudio-settings-row' data-library={row.name} data-enabled={row.enabled}>
            <div className='ownstudio-settings-row-text'>
                <div className='ownstudio-settings-row-name'>{row.name}
                    {row.enabled && <span className={codicon('info') + ' ownstudio-settings-info'} data-library-pin title={libraryPinHover(row)} />}
                </div>
                <div className='ownstudio-settings-row-line'>{row.line || ' '}</div>
                {said && <div className={'ownstudio-settings-said' + (said.ok ? ' ownstudio-ok' : '')} data-library-said>
                    {said.file
                        ? <a href='#' onClick={e => { e.preventDefault(); this.openAt(said.file!, said.line!); }}>{said.text}</a>
                        : said.text}
                </div>}
            </div>
            {proposal && <span className={`ownstudio-chip ownstudio-chip-proposal-${proposal.tone}`} data-library-proposal={proposal.tone}
                title='Open the pull request on GitHub' onClick={() => void open(this.opener, new URI(row.proposal!.url))}>{proposal.text}</span>}
            {chip && <span className={`ownstudio-chip ownstudio-chip-${chip.kind}`} data-library-chip={chip.kind}>{chip.text}</span>}
            <button className={'ownstudio-toggle' + (row.enabled ? ' ownstudio-on' : '') + (locked ? ' ownstudio-locked' : '')}
                role='switch' aria-checked={row.enabled} data-library-switch={row.name} disabled={!!this.busy}
                title={locked ? `${row.used_by!.file.replace(/^src\//, '')} uses it, line ${row.used_by!.line}` : row.enabled ? 'Used by this setup: switch off to remove it' : 'Switch on to use it'}
                onClick={() => void this.toggle(row)}><span /></button>
            <span className='ownstudio-settings-menu-anchor' data-library-menu={row.name}>
                <span className={codicon('ellipsis') + ' ownstudio-settings-more'} data-library-more={row.name}
                    onClick={() => { this.menu = this.menu === row.name ? undefined : row.name; this.update(); }} />
                {this.menu === row.name && <div className='ownstudio-settings-menu'>
                    {canEdit && <div data-library-action='edit' onClick={() => void this.editLibrary(row)}>Edit this library</div>}
                    {row.edited && <div data-library-action='done' onClick={() => void this.openForm(row, 'done')}>Done editing…</div>}
                    {canPropose && <div data-library-action='propose' onClick={() => void this.openForm(row, 'propose')}>Propose to OwnTech…</div>}
                    {row.web && <div data-library-action='show' onClick={() => { this.menu = undefined; void open(this.opener, new URI(row.web!)); this.update(); }}>Show its code</div>}
                    {row.enabled && !row.offered && <div data-library-action='remove' onClick={() => void this.toggle(row)}>Remove</div>}
                    {!row.web && !canEdit && !row.edited && !(row.enabled && !row.offered) && <div className='ownstudio-muted'>Nothing to do here</div>}
                </div>}
            </span>
            {form && <form className='ownstudio-library-form' data-library-form={form.kind} onSubmit={e => { e.preventDefault(); void this.submitForm(); }}>
                <input className='theia-input' autoFocus data-library-form-text value={form.text}
                    placeholder={form.kind === 'done' ? 'What did you change? One line, e.g. Filters: faster PI anti-windup' : 'The pull request, in one line'}
                    onChange={e => { this.form = { ...form, text: e.currentTarget.value }; this.update(); }} />
                <button type='submit' className='theia-button' data-library-form-confirm disabled={!!this.busy}>
                    {form.kind === 'done' ? 'Keep it' : this.busy === row.name ? 'Proposing…' : 'Open the pull request'}</button>
                <button type='button' className='theia-button secondary' onClick={() => { this.form = undefined; this.update(); }}>Cancel</button>
            </form>}
        </div>;
    }
}

@injectable()
export class SetupSettingsContribution implements CommandContribution {
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    @inject(UpdatesModel) protected readonly updates: UpdatesModel;

    async open(section: SettingsSection = 'libraries'): Promise<SetupSettingsWidget> {
        void this.updates.check();          // Q328: looked for when Setup settings opens
        const widget = await this.widgets.getOrCreateWidget<SetupSettingsWidget>(SETUP_SETTINGS_WIDGET_ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        } else {
            void widget.reload();
        }
        widget.showSection(section);
        await this.shell.activateWidget(widget.id);
        return widget;
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(SETUP_SETTINGS_COMMAND, { execute: (section?: SettingsSection) => this.open(section) });
    }
}
