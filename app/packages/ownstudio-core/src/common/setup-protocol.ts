// SPDX-License-Identifier: LGPL-2.1-only
// Setups and the Start page (ADR 0025, ADR 0030): the backend runs
// ownstudio_lab.start and ownstudio_lab.setups and returns their JSON.
import type { FeedbackNote } from './feedback.js';
import type { CodeRead } from './code-reading.js';

/** W12: a write into main.cpp worked out by the backend: the new text and the line it is about, or why not. */
export type StubResult = { ok: true; text: string; line: number } | { ok: false; reason: string };
import type { SettingChange, SetupReading, WriteResult } from './setup-reading.js';
import { DesignSheets } from './design-sheet.js';
import type { SetupSkill, SkillAdded, SkillsUpdate } from './skills.js';
import type { SetupRequirements } from './requirement-badges.js';

export const SETUP_SERVICE_PATH = '/services/ownstudio-setup';
export const SetupService = Symbol('SetupService');

export interface StartBoard { board: string; label: string; summary: string; controller?: string; defined: boolean }
export interface RecentSetup { name: string; board: string; path: string; modified: number }
export interface ExampleEntry { board: string; group: string; name: string; title: string; path: string; description?: string; extras: boolean }
export interface PlantSync {
    changed: Record<string, number>;
    values: Record<'Vin' | 'Rload' | 'L' | 'C', number>;
    canvas: unknown;
    plant: string;
}

export interface StartInfo {
    boards: StartBoard[];
    recent: RecentSetup[];
    examples: ExampleEntry[];
    examplesFound: boolean;
    /** Where OwnStudio keeps setups and caches (OWNSTUDIO_HOME, else ~/OwnStudio). */
    home: string;
}

export interface MoveResult { strip: TimelineStrip; preview?: DotPreview }

export interface SetupService {
    startInfo(): Promise<StartInfo>;
    /** Windows rush: saves a trial note in <home>/feedback/<time>/ (note.md, screenshot.png); returns that folder. */
    saveFeedback(note: FeedbackNote): Promise<string>;
    /** Windows rush: opens <home>/feedback in the system's file browser; returns its path. */
    openFeedbackFolder(): Promise<string>;
    /** Windows rush: opens the trial questionnaire (resources/questionnaire.html) in the system's browser; its path, or undefined. */
    openQuestionnaire(): Promise<string | undefined>;
    /** F13: fetches OwnTech Core into the local mirror; offline, the mirror as it is serves (updated false). */
    updateCore(): Promise<{ updated: boolean }>;
    /** Creates a setup from Core plus the board's plant, under <home>/setups; returns its folder. */
    createSetup(board: string, name: string): Promise<string>;
    /** True when `folder` holds ownstudio/setup.yaml. */
    isSetup(folder: string): Promise<boolean>;
    /** The setup's name, board and branch; undefined when `folder` is not a setup. */
    describeSetup(folder: string): Promise<SetupSummary | undefined>;
    /** Loads an example (a path in the examples index) on its own branch (plan U7). */
    loadExample(folder: string, example: string): Promise<ExampleLoaded>;
    /** L1: the rows of Setup settings › Libraries; `fetch` fills OwnStudio's library cache first (lines, headers). */
    libraries(folder: string, fetch?: boolean): Promise<LibraryRow[]>;
    /** L1 (Q351): a switch on or off, one timeline dot; refused, with the line, for a library the code includes. */
    setLibrary(folder: string, name: string, on: boolean): Promise<{ commit: string }>;
    /** L1: Add a library by its GitHub address, pinned to its default branch, one dot. */
    addLibrary(folder: string, address: string): Promise<{ name: string; commit: string; pin: string; branch: string | null }>;
    /** L2: Settings › Updates as last found (no fetch). */
    updatesStatus(folder: string): Promise<UpdatesStatus>;
    /** L2 (Q328): looks for new commits of Core and of the libraries; applies nothing. */
    checkUpdates(folder: string): Promise<UpdatesStatus>;
    /** L2 (Q350): the gear's dot goes once Updates was seen. */
    updatesSeen(folder: string): Promise<UpdatesStatus>;
    /** L2 (Q346): Core's update as one dot, on the side as a lane, or conflicts waiting. */
    applyCoreUpdate(folder: string): Promise<CoreUpdateResult>;
    /** L2 (Q332): each library with an update moves its pin; one dot. */
    updateLibraries(folder: string): Promise<{ commit: string; moved: string[] }>;
    /** L2: Resolve…, the merge on a separate copy; Finish commits it on its lane; Abort drops the copy. */
    resolveCoreUpdate(folder: string): Promise<NonNullable<UpdatesStatus['resolving']>>;
    finishCoreUpdate(folder: string): Promise<{ branch: string; commit: string }>;
    abortCoreUpdate(folder: string): Promise<UpdatesStatus>;
    /** L3 (Q349): who is signed in to GitHub; sign-in by device flow, asked only when something needs it. */
    githubWhoami(): Promise<{ signed_in: boolean; login: string | null }>;
    githubStartSignIn(): Promise<SignInCode>;
    githubPollSignIn(deviceCode: string): Promise<{ state: 'pending' | 'slow_down' | 'signed_in'; login?: string }>;
    githubSignOut(): Promise<{ signed_in: boolean }>;
    /** L3: Settings › Sharing (no network). */
    sharingStatus(folder: string): Promise<SharingStatus>;
    /** L3 (Q330, Q333, Q337): the branch and its timeline to the person's fork of Core, or a private repository. */
    share(folder: string, visibility: 'public' | 'private', what: string): Promise<NonNullable<SharingStatus['shared']>>;
    /** L3 (Q338): Invite… by GitHub names, to the private repository. */
    invite(folder: string, names: string[]): Promise<{ invited: { login: string; accepted: boolean }[] }>;
    invited(folder: string): Promise<{ login: string; accepted: boolean }[]>;
    /** L3 (Q334): an edited library's commit to the person's fork of it; lib_deps back to a pinned URL. */
    publishLibrary(folder: string, name: string): Promise<{ name: string; url: string; commit: string }>;
    /** L6 (Q334): Edit this library: a clone in libs/<name>; returns the file to open. */
    editLibrary(folder: string, name: string): Promise<{ path: string; open: string | null }>;
    /** L6 (Q334): Done editing: the clone's changes committed with one line, the setup pinned to that commit. */
    doneEditing(folder: string, name: string, line: string): Promise<{ commit: string }>;
    /** L6 (Q343): the pull request's one line, from the commit messages. */
    proposalTitle(folder: string, name: string): Promise<string>;
    /** L6 (Q343): Propose to OwnTech…: the commit on the person's fork, then a pull request. */
    proposeLibrary(folder: string, name: string, title: string): Promise<LibraryProposal>;
    /** L6: the pull requests' states now. */
    proposals(folder: string): Promise<Record<string, LibraryProposal>>;
    /** L5 (Q335, Q340–Q342): Get them, a colleague's new dots. */
    getThem(folder: string): Promise<GetThemResult>;
    /** L4 (Q336): Settings › People; OwnTech first and fixed. */
    people(): Promise<Person[]>;
    follow(login: string): Promise<Person[]>;
    unfollow(login: string): Promise<Person[]>;
    /** L4 (Q339): the gallery of File → Open from GitHub…, newest first. */
    gallery(): Promise<Gallery>;
    /** L4 (Q340): the person's copy of a card's setup, the author as a remote; returns its folder. */
    openCard(card: GalleryCard): Promise<{ setup: string; branch: string; remote: string }>;
    /** The canvas section of ownstudio/setup.yaml (plan U8). */
    readCanvas(folder: string): Promise<unknown>;
    /** Writes the canvas section, leaving the rest of setup.yaml as it is. */
    writeCanvas(folder: string, canvas: unknown): Promise<void>;
    /** Commits the setup as one timeline dot (U5's events). */
    commitEvent(folder: string, event: string, summary: string, exclude?: string[]): Promise<void>;
    /** K5 (Q360): the agent's reason marks the next dots (AI mark); undefined ends the marking. */
    takeoverMark(folder: string, reason?: string): Promise<void>;
    /** K3/K5: a request or answer file of the agents' tools, written aside then renamed: never read half written. */
    writeWhole(file: string, text: string): Promise<void>;
    /** F2: the plant file is as OwnStudio last wrote it from the canvas (not a PulsimGui save). */
    isOwnPlantWrite(folder: string): Promise<boolean>;
    /** V14: setup.yaml's canvas when the file is not the one OwnStudio last wrote (git, an agent, an editor); else undefined. */
    canvasWrittenElsewhere(folder: string): Promise<unknown | undefined>;
    /**
     * #56: whether this computer has room to watch the setup's files (inotify instances and watches, which other
     * programs may hold). A folder to try on; none means OwnStudio's home.
     */
    fileWatching(folder?: string): Promise<FileWatching>;
    /**
     * F8 (Q179): the serial number of the Spin this setup works with, when several are plugged in.
     * Kept in the setup's .git folder: it belongs to the bench, not to the design, so it is not a
     * timeline dot and going back to an old dot keeps it.
     */
    boardChoice(folder: string): Promise<string | undefined>;
    /** F16: a board's description (boards/<board>/board.yaml), for Boards manager and Board datasheet. */
    boardDescription(board: string): Promise<{ path: string; text: string } | undefined>;
    setBoardChoice(folder: string, serial: string | undefined): Promise<void>;
    /** Board description plus the setup Core clone's devicetree values (plan U9). */
    boardDefinition(folder: string): Promise<BoardDefinition>;
    /** V5 (ADR 0027): what setup_routine() in src/main.cpp sets, each setting with its origin. */
    readSetup(folder: string): Promise<SetupReading>;
    /** V6: the same, of main.cpp's text as the editor has it (a canvas edit not saved yet). */
    readSetupText(text: string): Promise<SetupReading>;
    /** W11 (ADR 0037): the code reading of src/main.cpp and data_objects.yaml as saved, or where the code stops reading. */
    readCode(folder: string): Promise<CodeRead>;
    /** W12 (Q310): main.cpp's text with a serial command's stub added (its case and menu line), read back; or why not. */
    addSerialCommand(text: string, char: string, label: string): Promise<StubResult>;
    /** W12: main.cpp's text without a command's stub, while it is still the stub; or why not. */
    removeSerialCommand(text: string, char: string): Promise<StubResult>;
    /** W14: renamed live values moved in the setup's sequences (their monitored, captured and checked signals); the files changed. */
    renameInSequences(folder: string, paths: { from: string; to: string }[], dryRun?: boolean): Promise<string[]>;
    /** V10: does the control code compile for the simulator (its own command, -fsyntax-only)? The first error if not. */
    checkControl(folder: string): Promise<ControlCheck>;
    /** V6 (frame 18): the line edits that write `change` into setup_routine() of `text`, or why not. */
    writeSetting(text: string, change: SettingChange): Promise<WriteResult>;
    /** V12 (frame 25): the wiring diagram the canvas needs, rendered with draw.io's viewer; or why there is none. */
    wiringDiagram(canvas: unknown): Promise<WiringShown>;
    /** V12: writes it to <setup>/ownstudio/wiring/<template>.svg|pdf|drawio; the file's path. */
    exportWiring(folder: string, canvas: unknown, format: 'svg' | 'pdf' | 'drawio'): Promise<string>;
    /** V12: writes the filled .drawio to the setup and opens it in draw.io, when installed; the file's path. */
    editWiring(folder: string, canvas: unknown): Promise<string>;
    /** Opens the setup-owned plant in the pip-installed PulsimGui (plan U14). */
    openPulsimGui(folder: string): Promise<void>;
    /** Copies a saved plant's named Vin/Rload/L/C values back to the canvas. */
    syncPlantValues(folder: string): Promise<PlantSync>;
    /** The timeline strip: the dots of the line being worked on, and where HEAD is (plan U18). */
    timelineStrip(folder: string): Promise<TimelineStrip>;
    /** HEAD and branch only, cheap enough to poll. */
    head(folder: string): Promise<SetupHead>;
    /** One dot compared with now: details, its canvas, the diff to the working tree. */
    previewDot(folder: string, commit: string): Promise<DotPreview>;
    /** Shows the setup as it was at a dot (S7): unsaved work is committed first, no branch until an edit. */
    /** F17: the move returns the new strip, and the preview of `previewOf` (the selected dot), from one process. */
    restoreDot(folder: string, commit: string, previewOf?: string): Promise<MoveResult>;
    /** Leaves a restored dot for the latest dot of the branch it came from. */
    backToLatest(folder: string, previewOf?: string): Promise<MoveResult & { branch: string | null }>;
    milestone(folder: string, name: string): Promise<void>;
    newBranch(folder: string, name: string): Promise<string>;
    /** V13: a lane's branch renamed (slugged); its new name. */
    renameBranch(folder: string, branch: string, name: string): Promise<string>;
    /** V13: a lane hidden from the strip, or shown again; nothing is deleted. The hidden lanes. */
    hideLane(folder: string, branch: string, hidden: boolean): Promise<string[]>;
    /** #59: back to a branch just left (Undo after loading an example). */
    switchBranch(folder: string, branch: string): Promise<void>;
    /** The setup's design sheets; a setup made before them gets its board's, committed (plan U16). */
    designSheets(folder: string): Promise<DesignSheets>;
    /** K2: the setup's skills (ownstudio_lab.skills status), after mirroring them into .claude/skills/. */
    skills(folder: string): Promise<SetupSkill[]>;
    /** K2: the board's newer versions of the unedited skills, one update dot; edited ones come back in `kept`. */
    updateSkills(folder: string, names?: string[]): Promise<SkillsUpdate>;
    /** K4: a skill from a folder or a GitHub address, one dot; `choose` when the source holds several and `pick` is not given. */
    addSkill(folder: string, source: string, pick?: string): Promise<SkillAdded>;
    /** W7: ownstudio/requirements.yaml judged from the records (ownstudio_lab.requirements); file false without one. */
    requirements(folder: string): Promise<SetupRequirements>;
    /** Runs ownstudio/design/<sheet>.py --json in the setup with these arguments; its JSON. */
    runDesignSheet(folder: string, sheet: string, args: (string | number)[]): Promise<unknown>;
}

/** V12: the wiring diagram as the Lab shows it; `drawio` says whether draw.io's desktop app is installed. */
export type WiringShown = { ok: true; template: string; title: string; from: string; labels: Record<string, string>; svg: string; drawio: boolean }
    | { ok: false; reason: string; drawio: boolean };

/** V13 (Q276, Q281): a branch that leaves the line being worked on, at the line's dot `from`. */
/** L5: by, a colleague's lane (their dots, got by Get them); ghost, their dots from before they rewrote their history. */
export interface TimelineLane { name: string; from: string; hidden: boolean; dots: TimelineDot[]; by?: string; ghost?: boolean }

/** L5 (Q341): by, the colleague who made it, when not the person's own. */
/** ai: K5 (Q360), the agent's reason for a dot made during an AI takeover. */
export interface TimelineDot {
    commit: string; event: string; summary: string; date: string; by?: string | null; verdict?: string | null; ai?: string | null
}
export interface SetupHead { head: string; branch: string | null }
export interface TimelineStrip extends SetupHead {
    restored_from: string | null;
    detached: boolean;
    dirty: boolean;
    dots: TimelineDot[];
    /** #67: commits of the line where other branches leave, and which. */
    forks?: Record<string, string[]>;
    /** V13: a lane for each branch that leaves the line, the most recent first: its own dots, after `from`. */
    lanes?: TimelineLane[];
}
export interface DotPreview {
    commit: string; short: string; summary: string; event: string; date: string;
    head: boolean;
    canvas: unknown;
    files: string[];
    diff: string;
    truncated: boolean;
}

/** #56: `ownstudio_lab.file_watching`'s answer: the warning to show when something is short. */
export interface FileWatching { ok: boolean; missing?: 'instances' | 'watches' | null; message?: string }
export interface SetupSummary { name: string; board: string; branch: string | null }
export interface ExampleLoaded {
    branch: string; previous_branch: string; commit: string; files: string[]; extras: boolean;
    /** L1 (Q331): the libraries pinned in the example's dot; those that could not be reached stay unpinned. */
    libraries?: { pinned: string[]; unreached: Record<string, string> };
}

/** L2: what Setup settings › Updates shows (ownstudio_lab.updates.status). */
export interface UpdatesStatus {
    checked: string | null;
    core: { branch: string | null; head: string | null; new: number; commits: string[] } | null;
    libraries: { name: string; pin: string; branch: string; head: string; new: number | null; commits: string[] }[];
    problems: string[];
    /** A Core update that conflicts with the setup's changes, waiting (Q346). */
    conflicts: { head: string; files: string[]; branch: string } | null;
    /** A merge being resolved on a separate copy. */
    resolving: { path: string; branch: string; files: string[]; head: string; versions: Record<string, { base: string; mine: string; core: string }> } | null;
    /** The last Core update merged on the side: its lane. */
    side: { head: string; branch: string; files: string[] } | null;
    /** L5 (frame 48): a colleague's new dots, for a setup opened from their share. */
    colleague?: ColleagueLine | null;
    news: boolean;
    /** False while something new waits unseen: the gear's dot (Q350). */
    seen: boolean;
}

export interface ColleagueLine {
    login: string; branch: string; remote: string; name?: string; what?: string; date?: string; head?: string;
    new: number; unreachable: boolean; rewritten?: boolean; problem?: string;
}

/** L5: what Get them did, case by case (frame 49). */
export interface GetThemResult {
    case: 1 | 2 | 3 | 4 | 5;
    login: string;
    got: number;
    last: { commit: string; summary: string; event: string };
    lane: string | null;
    before: string | null;
    kept: string | null;
    moved: boolean;
    back: string | null;
    from?: { commit: string; summary: string; date: string };
}

export type CoreUpdateResult = { result: 'updated'; commit: string; branch: string } | { result: 'side'; branch: string; files: string[] }
    | { result: 'conflicts'; files: string[] };

/** L3: a GitHub sign-in by device flow in progress. */
export interface SignInCode { user_code: string; verification_uri: string; device_code: string; interval: number; expires_in: number }

/** L3: what Setup settings › Sharing shows (ownstudio_lab.sharing.status). */
export interface SharingStatus {
    signed_in: boolean;
    login: string | null;
    branch: string | null;
    visibility: 'public' | 'private';
    /** Q337: "What is it?", from setup.yaml, else the last milestone. */
    what: string;
    what_from_milestone: boolean;
    shared: { url: string; visibility: 'public' | 'private'; repo: string; branch: string; commit: string } | null;
    /** Q334: edited libraries whose commit no remote holds. */
    unpublished: { name: string; commit: string; origin: string }[];
}

/** L4: someone followed in Setup settings › People. */
export interface Person { login: string; fixed: boolean; shared?: number }

/** L4: a card of the gallery, drawn from the shared branch's ownstudio/setup.yaml. */
export interface GalleryCard {
    owner: string;
    repo: string;
    /** Empty for an invitation not accepted yet (its branches cannot be read before). */
    branch: string;
    name: string;
    board: string;
    /** "What is it?", written when sharing. */
    what: string;
    canvas: { nodes?: { id: string; part: string }[]; wires?: unknown[] } | null;
    date: string;
    private: boolean;
    invitation: string | null;
}

export interface Gallery { cards: GalleryCard[]; people: Person[]; unreachable: string[] }

/** L1: a row of Setup settings › Libraries (ownstudio_lab.libraries.Library). */
export interface LibraryRow {
    name: string;
    url: string;
    /** From the library's library.json. */
    line: string;
    enabled: boolean;
    /** Core enables it. */
    recommended: boolean;
    /** Core's platformio.ini lists it (else the person added it). */
    offered: boolean;
    pin: string | null;
    branch: string | null;
    status: 'pinned' | 'not pinned' | 'recommended' | 'off' | 'edited';
    /** Q351: where the code includes it; such a library cannot be switched off. */
    used_by: { file: string; line: number } | null;
    /** The library at its pin, on GitHub. */
    web: string | null;
    /** L6 (Q334): while edited in libs/<name>: the commit pinned, where it came from, whether a remote has it, unsaved changes. */
    edited?: { at: string; origin: string; unpublished: boolean; dirty: boolean } | null;
    /** L6 (Q343): its pull request. */
    proposal?: LibraryProposal | null;
    /** L6: the person's fork it is pinned to, after Share. */
    fork?: string | null;
}

export interface LibraryProposal { number: number; url: string; state: 'open' | 'closed'; merged: boolean }

export interface BoardLeg {
    name: string;
    pwm_devices: string[];
    dead_time_ns: number[];
    modulation: string;
    pwm_pins: number[];
    enabled: boolean;
}

export interface BoardSensor { name: string; adc: string | null; enabled: boolean; gain?: number | null; offset?: number | null }
export interface BoardThreshold { sensor: string; low: number; high: number; enabled: boolean }
export interface PortSensorRating { sensor: string; low: number; high: number }
export interface InsideBlockDescription { label: string; side: 'power' | 'control' | 'centre'; at: [number, number] }
/** V10: the Simulation checklist's "Control code" line. */
export interface ControlCheck { ok: boolean; file?: string | null; line?: number | null; message?: string }

export interface BoardDefinition {
    name: string;
    version: string;
    overlay: string;
    default_frequency_hz: number;
    min_frequency_hz: number;
    legs: BoardLeg[];
    sensors: BoardSensor[];
    thresholds: BoardThreshold[];
    port_ratings: Record<string, { voltage?: PortSensorRating; current?: PortSensorRating }>;
    description: {
        board: string;
        label: string;
        controller: string;
        ports: Record<string, unknown>;
        /** V3: the board's own L and C (board.yaml), the reference a what-if is told apart from. */
        hardware?: Record<string, unknown>;
        inside: {
            blocks: Record<string, InsideBlockDescription>;
            signals: [string, string, string][];
            ports_on: string;
            isolation: boolean;
        };
    };
}

/** A folder name from what the user typed. */
export function setupSlug(name: string): string {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'setup';
}
