// SPDX-License-Identifier: LGPL-2.1-only
/**
 * V9 (Q255, ADR 0027): what setup_routine() sets, for the Python side (the simulator and the Design sheets),
 * read by the same tree-sitter reader as the canvas. Prints the SetupReading of a main.cpp as JSON.
 *
 *     node lib/node/read-setup-cli.js <main.cpp> [--refusal]
 *
 * Inside the app, the backend gives Python its own Node (Electron's, with ELECTRON_RUN_AS_NODE) and this
 * file's path; outside, Python finds `node` on the PATH and this file beside its own package.
 */
import * as fs from 'node:fs';
import { emptyReading } from '../common/setup-reading.js';
import { readSetup } from './setup-reader.js';
import { simulationRefusal } from '../common/simulation-coverage.js';

const [file, option] = process.argv.slice(2);
const reading = file && fs.existsSync(file) ? await readSetup(fs.readFileSync(file, 'utf8')) : emptyReading(false);
// --refusal: the Lab's sentence instead (simulation-coverage.ts), for test_setup_code.py to compare with the simulator's.
process.stdout.write(JSON.stringify(option === '--refusal' ? simulationRefusal(reading)?.sentence ?? null : reading) + '\n');
