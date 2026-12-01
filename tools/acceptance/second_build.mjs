// SPDX-License-Identifier: LGPL-2.1-only
// #58: with the real PlatformIO, a second build recompiles only what changed, and the firmware carries the
// right identity each time.   node tools/acceptance/second_build.mjs <throwaway built setup>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { BuildServiceImpl } from '../../app/packages/ownstudio-core/lib/node/build-service.js';

const setup = process.argv[2];
let failures = 0, lines = [];
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const service = new BuildServiceImpl();
service.setClient({ onBuildEvent: e => lines.push(e.text) });
service.refreshCodeTools = async () => 'fresh';
const identity = () => execFileSync('sh', ['-c', `strings '${setup}/.pio/build/USB/firmware.elf' | grep '"source_hash"'`], { encoding: 'utf8' });
const build = async () => { lines = []; const r = await service.build(setup); return { ...r, s: Math.round(r.duration_ms / 1000), compiled: lines.filter(l => /Compiling/.test(l)).length, now: identity() }; };
const first = await build();
console.log(`     first: ${first.s} s, ${first.compiled} files`);
const same = await build();
check(same.compiled <= 4, `without a change: ${same.compiled} files, ${same.s} s`);
fs.writeFileSync(`${setup}/src/main.cpp`, fs.readFileSync(`${setup}/src/main.cpp`, 'utf8').replace(/suspendBackgroundMs\((\d+)\)/, (m, n) => `suspendBackgroundMs(${Number(n) + 1})`));
const edit = await build();
check(edit.compiled <= 4 && edit.s < Math.max(20, first.s / 3), `after a one-line change: ${edit.compiled} files, ${edit.s} s (from zero: ${first.s} s)`);
check(edit.now.trim().split('\n').length === 1 && edit.now.includes(edit.identity.source_hash) && edit.identity.source_hash !== first.identity.source_hash, `the firmware carries its own identity, once (${edit.identity.source_hash})`);
check(execFileSync('git', ['-C', setup, 'status', '--porcelain', '--', 'zephyr'], { encoding: 'utf8' }) === '', "Core's files are as git has them");
process.exit(failures ? 1 : 0);
