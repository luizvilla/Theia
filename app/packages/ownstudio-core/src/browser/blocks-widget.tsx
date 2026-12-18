// SPDX-License-Identifier: LGPL-2.1-only
// T9 (#98, ADR 0036): the Blocks view of the critical task, a read-only pilot beside the code. Power API calls are named
// blocks, if/switch/loops C-shaped, OWN_TIMING sections hold their blocks, the rest grey C++. Times are measured only:
// the newest Timing check's, with a budget bar; "no check yet" before the first. A click selects the block's C++ lines.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ApplicationShell, OpenerService, ReactWidget, codicon, open } from '@theia/core/lib/browser';
import { EditorManager } from '@theia/editor/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { BlockTimes, CodeBlock, CriticalTask, blockTimes, readCriticalTask } from '../common/critical-blocks.js';
import { TimingModel } from './timing-model.js';

export const BLOCKS_WIDGET_ID = 'ownstudio.blocks';
export const BLOCKS_OPEN_COMMAND = { id: 'ownstudio.blocks.open', category: 'OwnStudio', label: 'View the critical task as blocks' };

@injectable()
export class BlocksWidget extends ReactWidget {
    @inject(TimingModel) protected readonly model: TimingModel;
    @inject(FileService) protected readonly files: FileService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(OpenerService) protected readonly opener: OpenerService;
    @inject(EditorManager) protected readonly editors: EditorManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    protected file: URI | undefined;
    protected task: CriticalTask | undefined;
    protected selected: string | undefined;

    @postConstruct()
    protected init(): void {
        this.id = BLOCKS_WIDGET_ID;
        this.title.label = 'Blocks';
        this.title.caption = 'The critical task as blocks (read-only): each block\'s time from the newest Timing check';
        this.title.iconClass = codicon('extensions');
        this.title.closable = true;
        this.addClass('ownstudio-panel');
        this.addClass('ownstudio-blocks');
        this.node.tabIndex = 0;
        this.model.onDidChange(() => this.update());                    // after every Timing check
        this.files.onDidFilesChange(event => {                          // after every save (and so every build)
            if (this.file && event.contains(this.file)) {
                void this.refresh();
            }
        });
        this.workspace.onWorkspaceChanged(() => void this.refresh());
        void this.refresh();
    }

    /** Rereads the setup's critical task: src/main.cpp, else the first source file that defines it. */
    async refresh(): Promise<void> {
        const root = (await this.workspace.roots)[0]?.resource;
        this.task = undefined;
        if (root) {
            const src = await this.files.resolve(root.resolve('src')).catch(() => undefined);
            const files = (src?.children ?? []).filter(c => /\.(c|cc|cpp)$/.test(c.name))
                .sort((a, b) => (a.name === 'main.cpp' ? -1 : b.name === 'main.cpp' ? 1 : a.name.localeCompare(b.name)));
            for (const f of files) {
                const text = (await this.files.read(f.resource).catch(() => undefined))?.value;
                const task = text ? readCriticalTask(text) : undefined;
                if (task) {
                    this.file = f.resource;
                    this.task = task;
                    break;
                }
            }
        }
        this.update();
    }

    protected async reveal(block: CodeBlock): Promise<void> {
        this.selected = `${block.from}-${block.to}`;
        this.update();
        if (!this.file) {
            return;
        }
        const range = { start: { line: block.from - 1, character: 0 }, end: { line: block.to, character: 0 } };
        // The editor already open on the file (left of the panel): select there, so the panel stays in view.
        const editor = this.editors.all.find(e => e.editor.uri.toString() === this.file!.toString());
        if (editor) {
            editor.editor.selection = { ...range, direction: 'ltr' };
            editor.editor.revealRange(range);
            await this.shell.activateWidget(editor.id);
            return;
        }
        await open(this.opener, this.file, { selection: range, mode: 'activate', widgetOptions: { area: 'main', mode: 'split-left', ref: this } });
    }

    protected render(): React.ReactNode {
        const task = this.task;
        if (!task) {
            return <div className='ownstudio-blocks-empty' data-blocks-empty>No loop_critical_task() in this setup's sources.</div>;
        }
        const times = blockTimes(this.model.record);
        const name = this.file?.path.base ?? '';
        return <div className='ownstudio-blocks-body' data-blocks-file={name} data-blocks-state={times?.state ?? ''}>
            {this.renderBudget(times)}
            <div className='ownstudio-blocks-list'>
                {times?.before.map(s => this.renderCore(s.name, s.mean_us, s.colour))}
                <div className='ownstudio-block-task' data-block-kind='task' data-us={times ? times.rest.toFixed(2) : undefined}
                    title={`${name}:${task.from}–${task.to}. Runs every period.`}>
                    <div className='ownstudio-block-task-head'>
                        <span>loop_critical_task()</span>
                        {times && <span className='ownstudio-block-us' title='The rest of your critical task: every line outside an OWN_TIMING section'>
                            rest {times.rest.toFixed(1)} µs</span>}
                    </div>
                    {task.blocks.map(b => this.renderBlock(b, times))}
                </div>
                {times?.after.map(s => this.renderCore(s.name, s.mean_us, s.colour))}
            </div>
        </div>;
    }

    /** Fills to the measured total against the control period, the budget marked; grey before the first check. */
    protected renderBudget(times: BlockTimes | undefined): React.ReactNode {
        if (!times || !times.period) {
            return <div className='ownstudio-blocks-budget ownstudio-blocks-budget-none' data-budget-level='none'
                title='The times come from a Timing check (Board › Timing check). No estimates.'>
                <div className='ownstudio-blocks-bar'><i style={{ width: 0 }} /></div><span>no check yet</span>
            </div>;
        }
        const over = times.budget !== null && (times.worst ?? times.total) > times.budget;
        const pct = (v: number) => `${Math.min(100, v / times.period! * 100)}%`;
        return <div className={`ownstudio-blocks-budget ownstudio-blocks-budget-${over ? 'over' : 'ok'}`} data-budget-level={over ? 'over' : 'ok'}
            data-total={times.total.toFixed(2)} title={`${times.state}, the slowest state. Worst tick ${times.worst?.toFixed(1) ?? '?'} µs; budget ${times.budget} µs of the ${times.period} µs period.`}>
            <div className='ownstudio-blocks-bar'>
                <i style={{ width: pct(times.total) }} />
                {times.budget !== null && <b style={{ left: pct(times.budget) }} />}
            </div>
            <span>{over ? '▲ ' : ''}{times.state} · {times.total.toFixed(1)} µs of {times.budget} µs</span>
        </div>;
    }

    protected renderCore(name: string, us: number, colour: string): React.ReactNode {
        return <div key={name} className='ownstudio-block ownstudio-block-core' data-block-kind='core' data-block-label={name} data-us={us.toFixed(2)}
            style={{ borderLeftColor: colour }} title='Measured in OwnTech Core, around your critical task'>
            <span>{name}</span><span className='ownstudio-block-us'>{us.toFixed(1)} µs</span>
        </div>;
    }

    protected renderBlock(b: CodeBlock, times: BlockTimes | undefined): React.ReactNode {
        const lines = `${b.from}-${b.to}`;
        const common = {
            'data-block-kind': b.kind, 'data-block-label': b.label, 'data-lines': lines,
            className: `ownstudio-block ownstudio-block-${b.kind}` + (this.selected === lines ? ' selected' : ''),
            title: `${b.text}\n\nLines ${b.from === b.to ? b.from : `${b.from}–${b.to}`}: click to select them in the code`,
        };
        const click = (e: React.MouseEvent) => { e.stopPropagation(); void this.reveal(b); };
        if (b.kind === 'section') {
            const us = times?.sections[b.section!];
            return <div key={`${lines}:${b.label}:${b.text.length}`} {...common} data-us={us?.toFixed(2)} onClick={click}>
                <div className='ownstudio-block-head'><span>⏱ {b.label}</span>
                    {us !== undefined ? <span className='ownstudio-block-us'>{us.toFixed(1)} µs{times?.budget ? ` · ${Math.round(us / times.budget * 100)} %` : ''}</span>
                        : times && <span className='ownstudio-block-us'>not measured yet</span>}</div>
                <div className='ownstudio-block-inner'>{b.blocks!.map(x => this.renderBlock(x, times))}</div>
            </div>;
        }
        if (b.kind === 'branch') {
            return <div key={`${lines}:${b.label}:${b.text.length}`} {...common} onClick={click}>
                {b.branches!.map((br, i) => <div key={i} className='ownstudio-block-arm'>
                    <div className='ownstudio-block-head'>{br.label}</div>
                    <div className='ownstudio-block-inner'>{br.blocks.map(x => this.renderBlock(x, times))}</div>
                </div>)}
            </div>;
        }
        return <div key={`${lines}:${b.label}:${b.text.length}`} {...common} onClick={click}>
            <span>{b.kind === 'api' ? b.label : b.text}</span>
        </div>;
    }
}
