// SPDX-License-Identifier: LGPL-2.1-only
// OwnStudio frontend module: branding, the window of 2.0 and the workbench views.
import { CodeReadingModel } from './code-reading-model.js';
import { CodeWriter } from './code-writer.js';
import { SpinnerDecorator } from './spinner-decorator.js';
import '../../src/browser/style/ownstudio.css';
import '../../src/browser/style/sequence.css';
import '../../src/browser/style/live-bar.css';
import '../../src/browser/style/spinner.css';
import { ContainerModule } from '@theia/core/shared/inversify';
import { CommandContribution, MenuModelRegistry } from '@theia/core/lib/common';
import {
    ApplicationShell, FrontendApplicationContribution, KeybindingContribution, WidgetFactory
} from '@theia/core/lib/browser';
import { TabBarToolbarContribution } from '@theia/core/lib/browser/shell/tab-bar-toolbar';
import { OwnStudioBrandingContribution, OwnStudioMonacoThemingService } from './ownstudio-branding-contribution.js';
import { MonacoThemingService } from '@theia/monaco/lib/browser/monaco-theming-service';
import { WorkbenchContribution } from './workbench-contribution.js';
import { OwnStudioApplicationShell } from './ownstudio-shell.js';
import { MenuMapContribution, OwnStudioMenuModelRegistry } from './menu-map-contribution.js';
import { SETUP_SERVICE_PATH, SetupService } from '../common/setup-protocol.js';
import { START_WIDGET_ID, StartWidget } from './start-widget.js';
import { ExampleContribution } from './example-contribution.js';
import {
    DesignPanelWidget, InspectorWidget, LabPanelWidget, PartsWidget
} from './window-widgets.js';
import { UndoRedoHandler } from '@theia/core/lib/browser/undo-redo-handler';
import { EditorsFollowSetup } from './editors-follow-setup.js';
import URI from '@theia/core/lib/common/uri';
import { OpenHandler, StatusBar } from '@theia/core/lib/browser';
import { LanguageGrammarDefinitionContribution } from '@theia/monaco/lib/browser/textmate';
import { CodeToolsContribution, OwnStudioStatusBar } from './code-tools-contribution.js';
import { SetupGrammars } from './grammars-contribution.js';
import { REPORT_WIDGET_ID, ReportOpenHandler, ReportOptions, ReportWidget } from './report-widget.js';
import {
    SequenceContribution, SequenceOpenHandler, sequenceWidgetFactory
} from './sequence/sequence-open.js';
import { WIRING_WIDGET_ID, WiringContribution, WiringWidget } from './wiring-widget.js';
import { SETUP_SETTINGS_WIDGET_ID, SetupSettingsContribution, SetupSettingsWidget } from './setup-settings-widget.js';
import { UpdatesModel } from './updates-model.js';
import { GitHubSignIn } from './github-sign-in.js';
import { GALLERY_WIDGET_ID, GalleryContribution, GalleryWidget } from './gallery-widget.js';
import { SetupUndoHandler } from './undo-surfaces.js';
import { CanvasWidget } from './canvas-widget.js';
import { BOTTOM_SLOTS, RIGHT_SLOTS, WORKBENCH_SLOTS } from '../common/window-layout.js';
import { WORKBENCHES, widgetId } from './workbenches.js';
import { ServiceConnectionProvider } from '@theia/core/lib/browser/messaging/service-connection-provider';
import { PreferenceContribution } from '@theia/core/lib/common/preferences';
import { BOARD_SERVICE_PATH, BoardService } from '../common/board-protocol.js';
import { MissionService } from './mission-service.js';
import { BoardClientImpl, BoardModel } from './board-model.js';
import { BoardContribution, BoardPreferenceContribution } from './board-contribution.js';
import { FeedbackContribution } from './feedback-contribution.js';
import { SAFETY_WIDGET_ID, SafetyWidget } from './safety-widget.js';
import { SERIAL_LINK_WIDGET_ID, SerialLinkContribution, SerialLinkModel, SerialLinkWidget } from './serial-link-widget.js';
import { SerialCaptureState } from './serial-capture.js';
import { NameCheck } from './name-check.js';
import { CALIBRATION_WIDGET_ID, CalibrationContribution, CalibrationWidget } from './calibration-widget.js';
import { SAFETY_GALLERY_ID, SafetyGalleryContribution, SafetyGalleryWidget } from './safety-gallery-widget.js';
import { FileWatchingContribution } from './file-watching-contribution.js';
import { EXTENSIONS_LIMITS_ID, ExtensionsContribution, ExtensionsLimitsWidget, OwnStudioVSXExtensionsModel } from './extensions-contribution.js';
import { VSXExtensionsModel } from '@theia/vsx-registry/lib/browser/vsx-extensions-model.js';
import { SafetyContribution } from './safety-contribution.js';
import { LiveValues } from './live-values.js';
import { PANEL_WIDGET_FACTORY, PanelWidget, PanelWidgetOptions } from './panel-widget.js';
import { DATA_OBJECTS_WIDGET_ID, DataObjectsWidget } from './data-objects-widget.js';
import { LabWidget } from './lab-widget.js';
import { DesignWidget } from './design-widget.js';
import { DesignModel } from './design-model.js';
import { RequirementsModel } from './requirements-model.js';
import { ClaudeCodeChatAgent } from '@theia/ai-claude-code/lib/browser/claude-code-chat-agent';
import { CodexChatAgent } from '@theia/ai-codex/lib/browser/codex-chat-agent';
import { dropCancelledInlayHints } from './inlay-hints-cancellation.js';
import { WindowTitleUpdater } from '@theia/core/lib/browser/window/window-title-updater';
import { OwnStudioWindowTitleUpdater } from './window-title.js';
import { AgentInstallClientImpl, AgentInstallOffer, OwnStudioClaudeCodeChatAgent, OwnStudioCodexChatAgent } from './ai/agents.js';
import { AGENT_INSTALL_SERVICE_PATH, AgentInstallService } from '../common/agent-install-protocol.js';
import { AgentsBanner } from './ai/agents-banner.js';
import { SkillsModel } from './ai/skills-model.js';
import { WindowPointer } from './ai/pointer.js';
import { TakeoverState } from './ai/takeover-state.js';
import { AgentToolsHandler } from './ai/agent-tools.js';
import { StandInAgent, TakeoverContribution } from './ai/takeover-contribution.js';
import { ChatBannerProvider } from '@theia/ai-chat-ui/lib/browser/chat-banner-provider';
import { TimelineWidget } from './timeline-widget.js';
import { LiveBarContribution, LiveBarWidget } from './live-bar-widget.js';
import { TimelineModel } from './timeline-model.js';
import { TimelineContribution } from './timeline-contribution.js';
import { TIMELINE_PREVIEW_ID, TimelinePreviewWidget } from './timeline-preview-widget.js';
import { PROCEDURE_SERVICE_PATH, ProcedureService } from '../common/procedure-protocol.js';
import { ProcedureClientImpl, ProcedureModel } from './procedure-model.js';
import { RunGuard } from './run-guard.js';
import { PROCEDURE_WIDGET_ID, ProcedureWidget } from './procedure-widget.js';
import { CONTROL_CENTER_WIDGET_ID, ControlCenterWidget } from './control-center-widget.js';
import { LabContribution } from './lab-contribution.js';
import { BUILD_SERVICE_PATH, BuildService } from '../common/build-protocol.js';
import { BuildClientImpl, BuildContribution } from './build-contribution.js';
import { LabChecklistModel } from './lab-checklist-model.js';
import { SimulationChecklistModel } from './simulation-checklist-model.js';
import { LabListModel } from './lab-list-model.js';
import { LabChecklistContribution } from './lab-checklist-contribution.js';
import { LoadGaugeContribution } from './load-gauge-contribution.js';
import { TIMING_SERVICE_PATH, TimingService } from '../common/timing-protocol.js';
import { TimingClientImpl, TimingModel } from './timing-model.js';
import { TIMING_WIDGET_ID, TimingWidget } from './timing-widget.js';
import { TimingContribution } from './timing-contribution.js';
import { TimingLensContribution } from './timing-lens-contribution.js';
import { BLOCKS_WIDGET_ID, BlocksWidget } from './blocks-widget.js';
import { CanvasState } from './canvas-state.js';
import { PulsimGuiContribution } from './pulsimgui-contribution.js';
import { MenuCommandsContribution } from './menu-commands-contribution.js';
import { NavigatorWidgetFactory } from '@theia/navigator/lib/browser/navigator-widget-factory';
import { OwnStudioNavigatorWidgetFactory, SETUP_FILES_ID, SetupFilesContribution, SetupFilesWidget } from './setup-files-widget.js';

// #50: cancelled inlay-hint requests are not errors.
dropCancelledInlayHints();
import { readableConfirmDialogs } from './message-node.js';

// Luiz, W10's bench session: every dialog's message in short lines, at most a third of the window wide.
readableConfirmDialogs();

export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
    bind(MissionService).toSelf().inSingletonScope();
    bind(CodeReadingModel).toSelf().inSingletonScope();
    bind(CodeWriter).toSelf().inSingletonScope();

    bind(BoardClientImpl).toSelf().inSingletonScope();
    bind(BoardService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<BoardService>(ctx.container, BOARD_SERVICE_PATH, ctx.container.get(BoardClientImpl))
    ).inSingletonScope();
    bind(BoardModel).toSelf().inSingletonScope();
    bind(SetupService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<SetupService>(ctx.container, SETUP_SERVICE_PATH)
    ).inSingletonScope();
    bind(BuildClientImpl).toSelf().inSingletonScope();
    bind(BuildService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<BuildService>(ctx.container, BUILD_SERVICE_PATH, ctx.container.get(BuildClientImpl))
    ).inSingletonScope();
    bind(BuildContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(BuildContribution);
    bind(KeybindingContribution).toService(BuildContribution);
    bind(TabBarToolbarContribution).toService(BuildContribution);
    bind(FrontendApplicationContribution).toService(BuildContribution);
    // W17: the OwnTech logo in place of every turning arc.
    bind(SpinnerDecorator).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(SpinnerDecorator);
    bind(ExampleContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(ExampleContribution);
    bind(StartWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: START_WIDGET_ID, createWidget: () => ctx.container.get(StartWidget) })).inSingletonScope();
    bind(ProcedureClientImpl).toSelf().inSingletonScope();
    bind(ProcedureService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<ProcedureService>(ctx.container, PROCEDURE_SERVICE_PATH, ctx.container.get(ProcedureClientImpl))
    ).inSingletonScope();
    bind(LabChecklistModel).toSelf().inSingletonScope();
    bind(SimulationChecklistModel).toSelf().inSingletonScope();
    bind(LabListModel).toSelf().inSingletonScope();
    bind(ProcedureModel).toSelf().inSingletonScope();
    bind(RunGuard).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(RunGuard);
    bind(LabChecklistContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LabChecklistContribution);
    bind(TimingClientImpl).toSelf().inSingletonScope();
    bind(TimingService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<TimingService>(ctx.container, TIMING_SERVICE_PATH, ctx.container.get(TimingClientImpl))
    ).inSingletonScope();
    bind(TimingModel).toSelf().inSingletonScope();
    bind(TimingWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: TIMING_WIDGET_ID, createWidget: () => ctx.container.get(TimingWidget) })).inSingletonScope();
    bind(TimingContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(TimingContribution);
    bind(TabBarToolbarContribution).toService(TimingContribution);
    bind(FrontendApplicationContribution).toService(TimingContribution);
    bind(TimingLensContribution).toSelf().inSingletonScope();
    bind(BlocksWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: BLOCKS_WIDGET_ID, createWidget: () => ctx.container.get(BlocksWidget) })).inSingletonScope();
    bind(CommandContribution).toService(TimingLensContribution);
    bind(FrontendApplicationContribution).toService(TimingLensContribution);
    bind(LoadGaugeContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LoadGaugeContribution);

    // The user's own agents (SPEC §12, plan U17), without the modes that skip approval or the sandbox.
    // #47: installed on first use, from the AI tab.
    bind(AgentInstallClientImpl).toSelf().inSingletonScope();
    bind(AgentInstallService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<AgentInstallService>(ctx.container, AGENT_INSTALL_SERVICE_PATH, ctx.container.get(AgentInstallClientImpl))
    ).inSingletonScope();
    bind(AgentInstallOffer).toSelf().inSingletonScope();
    // K1 (#133, frame 68): the agents and their sign-in at the top of the AI tab.
    bind(SkillsModel).toSelf().inSingletonScope();
    // K3: OwnStudio's tools for agents, answered by this window; the pointer.
    bind(WindowPointer).toSelf().inSingletonScope();
    bind(TakeoverState).toSelf().inSingletonScope();
    // K5 (#137): the AI takeover's commands, the takeover grilling message and the window tests' stand-in agent.
    bind(StandInAgent).toSelf().inSingletonScope();
    bind(TakeoverContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(TakeoverContribution);
    bind(FrontendApplicationContribution).toService(TakeoverContribution);
    bind(AgentToolsHandler).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(AgentToolsHandler);
    bind(AgentsBanner).toSelf().inSingletonScope();
    bind(ChatBannerProvider).toService(AgentsBanner);
    rebind(ClaudeCodeChatAgent).to(OwnStudioClaudeCodeChatAgent).inSingletonScope();
    rebind(CodexChatAgent).to(OwnStudioCodexChatAgent).inSingletonScope();
    bind(ProcedureWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: PROCEDURE_WIDGET_ID,
        createWidget: () => ctx.container.get(ProcedureWidget),
    })).inSingletonScope();
    bind(FeedbackContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(FeedbackContribution);
    bind(FrontendApplicationContribution).toService(FeedbackContribution);
    bind(BoardContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(BoardContribution);
    bind(FrontendApplicationContribution).toService(BoardContribution);
    bind(PreferenceContribution).toConstantValue(BoardPreferenceContribution);

    // W3 (#89, frame 28): a classic example's serial data link
    bind(SerialCaptureState).toSelf().inSingletonScope();
    bind(RequirementsModel).toSelf().inSingletonScope();
    bind(NameCheck).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(NameCheck);
    bind(SerialLinkModel).toSelf().inSingletonScope();
    bind(SerialLinkWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: SERIAL_LINK_WIDGET_ID, createWidget: () => ctx.container.get(SerialLinkWidget) })).inSingletonScope();
    bind(SerialLinkContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(SerialLinkContribution);
    bind(CalibrationWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: CALIBRATION_WIDGET_ID, createWidget: () => ctx.container.get(CalibrationWidget) })).inSingletonScope();
    bind(CalibrationContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(CalibrationContribution);
    // W16 (#118): the Safety gallery, opened by the Experiment checklist's Safety button
    bind(SafetyGalleryWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: SAFETY_GALLERY_ID, createWidget: () => ctx.container.get(SafetyGalleryWidget) })).inSingletonScope();
    bind(SafetyGalleryContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(SafetyGalleryContribution);
    bind(SafetyWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: SAFETY_WIDGET_ID,
        createWidget: () => ctx.container.get(SafetyWidget),
    })).inSingletonScope();
    bind(SafetyContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(SafetyContribution);

    // #56: a warning at start when the computer has no room to watch files.
    bind(FileWatchingContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(FileWatchingContribution);

    // #48: the Extensions view on Open VSX, and what it says first.
    bind(OwnStudioVSXExtensionsModel).toSelf().inSingletonScope();
    rebind(VSXExtensionsModel).toService(OwnStudioVSXExtensionsModel);
    bind(ExtensionsLimitsWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: EXTENSIONS_LIMITS_ID,
        createWidget: () => ctx.container.get(ExtensionsLimitsWidget),
    })).inSingletonScope();
    bind(ExtensionsContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(ExtensionsContribution);
    bind(FrontendApplicationContribution).toService(ExtensionsContribution);

    bind(LiveValues).toSelf().inSingletonScope();
    bind(PanelWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: PANEL_WIDGET_FACTORY,
        createWidget: (options: PanelWidgetOptions) => ctx.container.get(PanelWidget).configure(options),
    })).inSingletonScope();
    bind(DataObjectsWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: DATA_OBJECTS_WIDGET_ID,
        createWidget: () => ctx.container.get(DataObjectsWidget),
    })).inSingletonScope();
    bind(ControlCenterWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: CONTROL_CENTER_WIDGET_ID,
        createWidget: () => ctx.container.get(ControlCenterWidget),
    })).inSingletonScope();
    bind(LabWidget).toSelf().inSingletonScope();
    bind(LabContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(LabContribution);

    bind(OwnStudioMonacoThemingService).toSelf().inSingletonScope();
    rebind(MonacoThemingService).toService(OwnStudioMonacoThemingService);
    bind(OwnStudioBrandingContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(OwnStudioBrandingContribution);

    // #62: the Code workbench's remarks.
    bind(CodeToolsContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(CodeToolsContribution);
    bind(OwnStudioStatusBar).toSelf().inSingletonScope();
    rebind(StatusBar).toService(OwnStudioStatusBar);
    bind(SetupGrammars).toSelf().inSingletonScope();
    bind(LanguageGrammarDefinitionContribution).toService(SetupGrammars);

    // #60: reports open as pages.
    bind(ReportWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: REPORT_WIDGET_ID,
        createWidget: async (options: ReportOptions) => {
            const widget = ctx.container.get(ReportWidget);
            await widget.setReport(new URI(options.uri));
            return widget;
        },
    })).inSingletonScope();
    bind(ReportOpenHandler).toSelf().inSingletonScope();
    bind(OpenHandler).toService(ReportOpenHandler);

    // Slice 3a, W0: a sequence of blocks (ownstudio/procedures/*.blockly) in the centre.
    bind(WidgetFactory).toDynamicValue(ctx => sequenceWidgetFactory(ctx.container)).inSingletonScope();
    bind(SequenceOpenHandler).toSelf().inSingletonScope();
    bind(OpenHandler).toService(SequenceOpenHandler);
    bind(SequenceContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(SequenceContribution);
    bind(TabBarToolbarContribution).toService(SequenceContribution);

    // V12: the wiring diagram, one in the centre.
    bind(WiringWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: WIRING_WIDGET_ID, createWidget: () => ctx.container.get(WiringWidget) })).inSingletonScope();
    bind(WiringContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(WiringContribution);
    bind(SetupSettingsWidget).toSelf();      // a new one after each close (WidgetManager keeps the open one)
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: SETUP_SETTINGS_WIDGET_ID, createWidget: () => ctx.container.get(SetupSettingsWidget) })).inSingletonScope();
    bind(SetupSettingsContribution).toSelf().inSingletonScope();
    bind(UpdatesModel).toSelf().inSingletonScope();
    bind(GitHubSignIn).toSelf().inSingletonScope();
    bind(GalleryWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: GALLERY_WIDGET_ID, createWidget: () => ctx.container.get(GalleryWidget) })).inSingletonScope();
    bind(GalleryContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(GalleryContribution);
    bind(CommandContribution).toService(SetupSettingsContribution);

    // #57: undo on the canvas and the Design sheets.
    bind(SetupUndoHandler).toSelf().inSingletonScope();
    bind(UndoRedoHandler).toService(SetupUndoHandler);

    // The window of 2.0 (plan U2): the timeline strip under the centre, the panels of frame 0.
    bind(TimelineWidget).toSelf().inSingletonScope();
    bind(LiveBarWidget).toSelf().inSingletonScope();     // W2: the live bar, above the centre
    bind(FrontendApplicationContribution).to(LiveBarContribution).inSingletonScope();
    // The timeline (plan U18): model, preview in the centre, History menu.
    bind(TimelineModel).toSelf().inSingletonScope();
    bind(EditorsFollowSetup).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(EditorsFollowSetup);
    bind(TimelineContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(TimelineContribution);
    // F15: a new widget each time: closing the tab disposes it, and a disposed singleton came back blank.
    bind(TimelinePreviewWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: TIMELINE_PREVIEW_ID,
        createWidget: () => ctx.container.get(TimelinePreviewWidget),
    })).inSingletonScope();
    bind(OwnStudioWindowTitleUpdater).toSelf().inSingletonScope();
    rebind(WindowTitleUpdater).toService(OwnStudioWindowTitleUpdater);
    bind(OwnStudioApplicationShell).toSelf().inSingletonScope();
    rebind(ApplicationShell).toService(OwnStudioApplicationShell);
    const panels = [
        [WORKBENCH_SLOTS[0].widgetId, DesignPanelWidget], [WORKBENCH_SLOTS[2].widgetId, LabPanelWidget],
        [RIGHT_SLOTS[0].widgetId, PartsWidget], [RIGHT_SLOTS[1].widgetId, InspectorWidget], [BOTTOM_SLOTS[0].widgetId, CanvasWidget],
    ] as const;
    for (const [id, widget] of panels) {
        bind(widget).toSelf().inSingletonScope();
        bind(WidgetFactory).toDynamicValue(ctx => ({ id, createWidget: () => ctx.container.get(widget) })).inSingletonScope();
    }
    bind(CanvasState).toService(CanvasWidget);
    // F9: the Code workbench's files in groups, Theia's file tree behind "Show all files".
    bind(SetupFilesWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: SETUP_FILES_ID, createWidget: () => ctx.container.get(SetupFilesWidget) })).inSingletonScope();
    bind(OwnStudioNavigatorWidgetFactory).toSelf().inSingletonScope();
    rebind(NavigatorWidgetFactory).toService(OwnStudioNavigatorWidgetFactory);
    bind(SetupFilesContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(SetupFilesContribution);
    bind(TabBarToolbarContribution).toService(SetupFilesContribution);
    bind(MenuCommandsContribution).toSelf().inSingletonScope();     // F16
    bind(CommandContribution).toService(MenuCommandsContribution);
    bind(PulsimGuiContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(PulsimGuiContribution);
    bind(FrontendApplicationContribution).toService(PulsimGuiContribution);

    // The eight menus (plan U3): the menu bar is common/menu-map.ts and nothing else.
    bind(OwnStudioMenuModelRegistry).toSelf().inSingletonScope();
    rebind(MenuModelRegistry).toService(OwnStudioMenuModelRegistry);
    bind(MenuMapContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(MenuMapContribution);

    bind(WorkbenchContribution).toSelf().inSingletonScope();
    for (const service of [CommandContribution, KeybindingContribution, FrontendApplicationContribution, TabBarToolbarContribution]) {
        bind(service).toService(WorkbenchContribution);
    }

    // Singletons: a workbench switch detaches the other centre view without disposing it.
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: widgetId(WORKBENCHES.find(wb => wb.id === 'lab')!),
        createWidget: () => ctx.container.get(LabWidget),
    })).inSingletonScope();
    bind(DesignModel).toSelf().inSingletonScope();
    bind(DesignWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: widgetId(WORKBENCHES.find(wb => wb.id === 'design')!),
        createWidget: () => ctx.container.get(DesignWidget),
    })).inSingletonScope();
});
