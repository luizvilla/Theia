#!/usr/bin/env node
// SPDX-License-Identifier: LGPL-2.1-only
// #62: a PlatformIO whose build fails with one error, on the call of suspendBackgroundMs in main.cpp.
import { readFileSync } from 'node:fs';
const lines = readFileSync('src/main.cpp', 'utf8').split('\n');
const line = Math.max(0, lines.findIndex(l => l.includes('suspendBackgroundMs(')));
const column = Math.max(0, lines[line].indexOf('suspendBackgroundMs')) + 5;
console.log('Processing USB (platform: ststm32; board: spin; framework: zephyr)');
console.log('Compiling .pio/build/USB/src/main.o');
console.log(`src/main.cpp:${line + 1}:${column}: error: 'nothing_here' was not declared in this scope`);
for (const file of ['zephyr/CMakeLists.txt', 'zephyr/boards/owntech/spin/spin.dts', 'zephyr/prj.conf']) { console.log(`${file}:1:1: note: in this file`); }
console.log('*** [.pio/build/USB/src/main.o] Error 1');
process.exit(process.argv.includes('compiledb') || process.argv.includes('clean') ? 0 : 1);
