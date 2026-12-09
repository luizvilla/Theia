// SPDX-License-Identifier: LGPL-2.1-only
import { OPEN_PROCEDURE_FILE_COMMAND } from './sequence/sequence-open.js';
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Message } from '@theia/core/shared/@lumino/messaging';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { codicon } from '@theia/core/lib/browser';
import { CommandService } from '@theia/core/lib/common';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WORKBENCHES, widgetId } from './workbenches.js';
import { MissionService } from './mission-service.js';
import { BoardModel } from './board-model.js';
import { boardName } from '../common/board-protocol.js';
import { countStates, stateInfo } from '../common/test-states.js';
import { OPEN_CONTROL_CENTER_COMMAND } from './control-center-widget.js';
import { ProcedureModel, RUN_PROCEDURE_COMMAND } from './procedure-model.js';
import { ProcedureInfo } from '../common/procedure-protocol.js';
import { LabChecklistModel } from './lab-checklist-model.js';
import { CHECK_ACTIONS } from '../common/lab-checklist.js';
import { CanvasState } from './canvas-state.js';
import { simulationMissing, wiredTo } from '../common/canvas-model.js';
import { simulationRefusal } from '../common/simulation-coverage.js';
import { ADD_BENCH_COMMAND } from '../common/menu-map.js';
import { OPEN_PULSIMGUI_COMMAND } from './pulsimgui-contribution.js';

export const OPEN_PANEL_COMMAND = { id: 'ownstudio.panel.open', category: 'OwnStudio', label: 'Open a Panel…' };
export const OPEN_DATA_OBJECTS_COMMAND = { id: 'ownstudio.dataObjects.open', category: 'OwnStudio', label: 'Open the Data Object Table' };

/** The Lab workbench's main view: the board, the mission's panels, the data objects. */
@injectable()
export class LabWidget extends ReactWidget {

    @inject(MissionService) protected readonly missions: MissionService;
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(FileService) protected readonly files: FileService;
    @inject(CommandService) protected readonly commands: CommandService;
    @inject(ProcedureModel) protected readonly procedures: ProcedureModel;
    @inject(LabChecklistModel) protected readonly checklist: LabChecklistModel;
    @inject(CanvasState) protected readonly canvas: CanvasState;

    protected panels: string[] = [];
    protected dataObjects = false;
    protected catalogue = false;

    @postConstruct()
    protected init(): void {
        const lab = WORKBENCHES.find(w => w.id === 'lab')!;
        this.id = widgetId(lab);
        this.title.label = lab.label;
        this.title.caption = lab.purpose;
        this.title.iconClass = lab.iconClass;
        this.title.closable = false;
        this.addClass('ownstudio-workbench');
        this.node.tabIndex = 0;
        this.missions.onDidChange(() => this.findPanels());
        this.missions.onDidChangeFiles(uris => uris.some(u => /\/panels\/|\/data_objects\.yaml$|\/tests\/catalogue\.yaml$/.test(u.path.toString())) && this.findPanels());
        this.board.onDidChange(() => this.update());
        this.procedures.onDidChange(() => this.update());
        this.checklist.onDidChange(() => this.update());
        this.canvas.onDidChange(() => this.update());
        this.findPanels();
    }

    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    protected async findPanels(): Promise<void> {
        const folder = this.missions.resolve('panels');
        try {
            const stat = folder ? await this.files.resolve(folder) : undefined;
            this.panels = (stat?.children ?? []).filter(c => c.name.endsWith('.panel.json')).map(c => c.name).sort();
        } catch {
            this.panels = [];
        }
        const has = async (file: string): Promise<boolean> => {
            const uri = this.missions.resolve(file);
            return !!uri && this.files.exists(uri);
        };
        [this.dataObjects, this.catalogue] = await Promise.all([has('data_objects.yaml'), has('tests/catalogue.yaml')]);
        this.update();
    }

    /**
     * F3 (Q173b, Q174): the same capture on the simulator, built from the canvas, with no board
     * needed. Greyed out with its sentence while the canvas lacks the source or the load.
     */
    protected simulateButton(p: ProcedureInfo): React.ReactNode {
        const missing = simulationMissing(this.canvas.model);
        const refused = this.refusal();
        return <button className='theia-button' data-run-target='simulator' data-ready={!missing && !refused}
            disabled={!!this.procedures.runningOn('simulator') || !!missing || !!refused}
            title={this.procedures.busySentence('simulator') ?? missing ?? refused?.sentence ?? 'Run this capture on the simulator, at the canvas\'s values'}
            onClick={() => this.commands.executeCommand(RUN_PROCEDURE_COMMAND.id, p, 'simulator')}>
            <span className={codicon('play')} /> Simulate{!missing && refused ? ` · ${refused.short}` : ''}</button>;
    }

    /** V9 (frame 24): what setup_routine() sets that the simulator cannot model, with its sentence. */
    protected refusal(): ReturnType<typeof simulationRefusal> {
        const reading = this.canvas.setupReading;
        const loaded = (['LOW1', 'LOW2'] as const).filter(port => wiredTo(this.canvas.model, port));
        return reading && simulationRefusal(reading, loaded);
    }

    protected simulateMissing(): React.ReactNode {
        const missing = simulationMissing(this.canvas.model);
        const refused = !missing && this.refusal();
        if (refused) {
            return <p className='ownstudio-simulate-missing' data-simulate-refused>{refused.sentence}</p>;
        }
        return missing && <p className='ownstudio-simulate-missing' data-simulate-missing>{missing}{' '}
            <button className='theia-button secondary' data-add-bench onClick={() => this.commands.executeCommand(ADD_BENCH_COMMAND)}>
                <span className={codicon('add')} /> Add the bench source and load</button></p>;
    }

    protected render(): React.ReactNode {
        const lab = WORKBENCHES.find(w => w.id === 'lab')!;
        const { link } = this.board;
        const firmware = this.checklist.checks().find(check => check.id === 'firmware')!;
        return <div className='ownstudio-workbench-body'>
            <h1 className='ownstudio-title'>{lab.label}</h1>
            <p className='ownstudio-workbench-purpose'>{lab.purpose}</p>
            <h2 className='ownstudio-emphasis'>Board</h2>
            <p>{link ? <>{boardName(link.product)} on {link.port}. {firmware.sentence}</>
                : 'No board linked.'}
                {link && firmware.action && <>{' '}<button className='theia-button secondary' data-firmware-action={firmware.action}
                    onClick={() => this.commands.executeCommand(CHECK_ACTIONS[firmware.action!].command)}>
                    {CHECK_ACTIONS[firmware.action].label}</button></>}</p>
            {/* #61 (Q242): panels, data objects and tests show where the setup has them; Monitor brings them to every setup. */}
            {(!!this.panels.length || this.dataObjects) && <h2 className='ownstudio-emphasis'>Panels</h2>}
            <div className='ownstudio-button-row'>
                {this.panels.map(p => <button key={p} className='theia-button' onClick={() => this.commands.executeCommand(OPEN_PANEL_COMMAND.id, `panels/${p}`)}>
                    <span className={codicon('dashboard')} /> {p.replace(/\.panel\.json$/, '')}</button>)}
                {this.dataObjects && <button className='theia-button secondary' onClick={() => this.commands.executeCommand(OPEN_DATA_OBJECTS_COMMAND.id)}>
                    <span className={codicon('symbol-field')} /> Data object table</button>}
            </div>
            <h2 className='ownstudio-emphasis'>Procedures</h2>
            {this.procedures.problem && <p className='ownstudio-problem'>{this.procedures.problem}</p>}
            {!this.procedures.procedures.length && <p className='ownstudio-muted'>This board offers no default procedure and the setup has none of its own.</p>}
            {this.procedures.procedures.map(p => {
                const ready = this.checklist.ready(p);
                const blocker = this.checklist.blocker(p);
                return <div key={p.path} className='ownstudio-card ownstudio-procedure-card'>
                <div className='ownstudio-card-title'>{p.title}
                    {p.power_on && <span className='ownstudio-muted' title='Switches the converter on: on the board it asks first'>
                        <span className={codicon('zap')} /> switches power on</span>}</div>
                <div className='ownstudio-muted'>{p.doc}</div>
                {p.capture ? <div className='ownstudio-capture-form'>
                    <div><span className='ownstudio-field-label'>Channels</span> {p.capture.channels.map(c => c.label).join(' · ')}</div>
                    <div><span className='ownstudio-field-label'>Trigger</span> {p.capture.reference.name.replace(/^w/, '')}{' '}
                        {p.capture.reference.from} → {p.capture.reference.to} {p.capture.reference.unit}</div>
                    <div><span className='ownstudio-field-label'>Window</span> {(p.capture.duration_s * 1e3).toFixed(0)} ms ·{' '}
                        {(p.capture.pretrigger_s * 1e3).toFixed(0)} ms before · {(p.capture.sample_period_s * 1e6).toFixed(0)} µs/sample</div>
                </div> : <div className='ownstudio-muted'>{p.tests.length ? `Tests ${p.tests.join(', ')} · ` : ''}<code>{p.path}</code></div>}
                <div className='ownstudio-button-row'>
                    {p.sequence && <button className='theia-button' data-open-sequence={p.path}
                        onClick={() => this.commands.executeCommand(OPEN_PROCEDURE_FILE_COMMAND.id, p.path)}>
                        <span className={codicon('list-tree')} /> Open the blocks</button>}
                    {(p.sequence ? [] : p.capture ? p.targets.filter(t => t === 'board') : p.targets).map(t => <button key={t} className={`theia-button${t === 'board' ? ` ownstudio-run-${ready ? 'ready' : 'blocked'}` : ' secondary'}`}
                        data-run-target={t} data-ready={t === 'board' ? ready : true}
                        disabled={!!this.procedures.runningOn(t as 'board' | 'simulator') || (t === 'board' && !ready)}
                        title={this.procedures.busySentence(t as 'board' | 'simulator') ?? (t === 'board' && blocker ? blocker.sentence : `Run on the ${t}`)}
                        onClick={() => this.commands.executeCommand(RUN_PROCEDURE_COMMAND.id, p, t)}>
                        <span className={codicon(t === 'board' ? 'circuit-board' : 'play')} /> {p.capture ? 'Capture from' : 'Run on'} the {t}
                        {t === 'board' && blocker ? ` · ${blocker.sentence}` : ''}</button>)}
                    {p.capture && p.targets.includes('simulator') && this.simulateButton(p)}
                    <button className='theia-button secondary' data-open-pulsimgui onClick={() => this.commands.executeCommand(OPEN_PULSIMGUI_COMMAND.id)}>
                        <span className={codicon('circuit-board')} /> Open in PulsimGui</button>
                </div>
                {p.capture && p.targets.includes('simulator') && this.simulateMissing()}
            </div>;
            })}
            {this.catalogue && <>
                <h2 className='ownstudio-emphasis'>Tests</h2>
                <p>{this.missions.tests
                    ? countStates(this.missions.tests.tests).map(s => `${stateInfo(s.id).word}: ${s.count}`).join(' · ')
                    : this.missions.testsProblem ?? 'Reading the test catalogue…'}</p>
                <div className='ownstudio-button-row'>
                    <button className='theia-button' onClick={() => this.commands.executeCommand(OPEN_CONTROL_CENTER_COMMAND.id)}>
                        <span className={codicon('checklist')} /> Control center</button>
                </div>
            </>}
            <p className='ownstudio-muted'>A capture is filed under <code>ownstudio/records/</code>; its portable HTML report is in{' '}
                <code>ownstudio/reports/</code>. Open the result for cursors, channel controls, zoom and pan, then simulate it at the recorded conditions.</p>
        </div>;
    }
}
