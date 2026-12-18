// SPDX-License-Identifier: LGPL-2.1-only
import { injectable } from '@theia/core/shared/inversify';
import { ChildProcessWithoutNullStreams, execFile, spawn } from 'child_process';
import * as readline from 'readline';
import * as fs from 'fs';
import * as path from 'path';
import { ownstudioPython } from './bundled-tools.js';
import { TimingClient, TimingEvent, TimingRecord, TimingService } from '../common/timing-protocol.js';

/**
 * Spawns `python -m ownstudio_lab.timing run SETUP --json` (slice 5, T2) and relays each JSON line to the frontend.
 * One check at a time: it holds the board from the TIMING image's flash to the user's firmware back.
 */
@injectable()
export class TimingServiceImpl implements TimingService {
    protected client: TimingClient | undefined;
    protected child: ChildProcessWithoutNullStreams | undefined;
    /** The setup folder the running check was started with: its stop file lives there (Windows). */
    protected folder: string | undefined;
    protected killTimer: ReturnType<typeof setTimeout> | undefined;

    setClient(client: TimingClient | undefined): void {
        this.client = client;
    }

    /** Windows rush: the shipped Python (python.exe on Windows) as the other services run it, not the machine's python3. */
    protected python(explicit?: string): string {
        return explicit || ownstudioPython();
    }

    async run(folder: string, python?: string, board?: string): Promise<void> {
        return this.start('run', folder, python, board);
    }

    async restore(folder: string, python?: string, board?: string): Promise<void> {
        return this.start('restore', folder, python, board);
    }

    protected async start(command: 'run' | 'restore', folder: string, python?: string, board?: string): Promise<void> {
        if (this.child) {
            throw new Error('A Timing check is already running.');
        }
        const args = ['-m', 'ownstudio_lab.timing', command, folder, '--json', ...(board ? ['--board', board] : [])];
        const child = spawn(this.python(python), args, { cwd: folder, env: { ...process.env, PYTHONUNBUFFERED: '1' } });
        this.child = child;
        this.folder = folder;
        let done = false;
        let stderr = '';
        const send = (event: TimingEvent) => {
            done ||= event.event === 'done';
            this.client?.onTimingEvent(event);
        };
        readline.createInterface({ input: child.stdout }).on('line', line => {
            this.armKill(child);
            try {
                send(JSON.parse(line) as TimingEvent);
            } catch {
                send({ event: 'log', text: line });
            }
        });
        child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
        child.on('error', err => send({ event: 'done', status: 2, error: `cannot start ${this.python(python)}: ${err.message}` }));
        child.on('exit', code => {
            if (this.child === child) {
                this.child = undefined;
                this.folder = undefined;
            }
            this.clearKill();
            if (!done) {
                send({ event: 'done', status: code ?? 2, error: stderr.trim().split('\n').slice(-3).join('\n') || 'stopped' });
            }
        });
    }

    async stop(): Promise<void> {
        this.interrupt();
    }

    /** The stop file the check turns into a KeyboardInterrupt (ownstudio_lab/timing.py `stop_file`). */
    static stopFile(folder: string): string {
        return path.join(folder, '.pio', 'ownstudio', 'timing', 'stop');
    }

    /** How long a stopped check may stay quiet (no line on stdout) before it is killed. */
    protected readonly killAfterMs = 60_000;
    /** Set once Stop was asked: from then on each line from the check re-arms the kill timer. */
    protected stopping: ChildProcessWithoutNullStreams | undefined;

    /**
     * Stop the check so the Python side's except-clause still puts the user's firmware back.
     * Elsewhere SIGINT does it. Windows rush: on Windows kill('SIGINT') ends the process at once,
     * so write the stop file instead, in the folder the check was started with.
     * A check still alive and quiet 60 s later is killed.
     */
    protected interrupt(): void {
        const child = this.child;
        if (!child) {
            return;
        }
        if (process.platform === 'win32' && this.folder) {
            const file = TimingServiceImpl.stopFile(this.folder);
            try {
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, '');
            } catch {
                child.kill();
                return;
            }
        } else {
            child.kill('SIGINT');
        }
        this.stopping = child;
        this.armKill(child);
    }

    protected armKill(child: ChildProcessWithoutNullStreams): void {
        if (this.stopping !== child) {
            return;
        }
        this.clearKill();
        this.killTimer = setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) {
                child.kill();
            }
        }, this.killAfterMs);
        this.killTimer.unref?.();
    }

    protected clearKill(): void {
        if (this.killTimer) {
            clearTimeout(this.killTimer);
            this.killTimer = undefined;
        }
    }

    protected query(python: string | undefined, args: string[]): Promise<unknown> {
        return new Promise((resolve, reject) => execFile(this.python(python), ['-m', 'ownstudio_lab.timing', ...args],
            { maxBuffer: 32 * 1024 * 1024, env: process.env }, (error, stdout, stderr) => {
                if (error) {
                    reject(new Error(stderr.trim() || error.message));
                    return;
                }
                try {
                    resolve(JSON.parse(stdout));
                } catch (err) {
                    reject(err);
                }
            }));
    }

    async latest(folder: string, python?: string): Promise<TimingRecord | null> {
        return await this.query(python, ['latest', folder]) as TimingRecord | null;
    }

    async list(folder: string, python?: string): Promise<Array<Pick<TimingRecord, 'path' | 'verdict' | 'headline' | 'date' | 'identity'>>> {
        return await this.query(python, ['list', folder]) as Array<Pick<TimingRecord, 'path' | 'verdict' | 'headline' | 'date' | 'identity'>>;
    }

    async load(recordPath: string): Promise<TimingRecord> {
        const record = JSON.parse(await fs.promises.readFile(path.join(recordPath, 'timing.json'), 'utf8')) as TimingRecord;
        return { ...record, path: recordPath };
    }

    dispose(): void {
        this.interrupt();
        this.child = undefined;
        this.folder = undefined;
    }
}
