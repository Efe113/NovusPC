'use strict';

/**
 * Prints what Novus detects about the Novus Stream install on this machine.
 * Run: node scripts/probe-stream.js [--update]
 * Outside Electron the `electron` module resolves to a path string, so the
 * module's own guards keep this usable as a plain Node script.
 */

const path = require('node:path');
const Module = require('node:module');

// Make `require('electron')` resolvable from the scripts folder.
Module.globalPaths.push(path.join(__dirname, '..', 'node_modules'));

const stream = require('../src/main/novus-stream.js');

(async () => {
  const info = await stream.detectNovusStream({ force: true });
  const short = {
    installed: info.installed,
    runnable: info.runnable,
    version: info.version,
    versionSource: info.versionSource,
    fileVersion: info.fileVersion,
    publisher: info.publisher,
    exePath: info.exePath,
    installDir: info.installDir,
    sizeMb: info.sizeMb,
    running: info.running,
    processCount: info.processes.count,
    memoryMb: info.processes.totalMemoryMb,
    source: info.source,
    evidence: info.evidence,
  };
  console.log(JSON.stringify(short, null, 2));

  if (process.argv.includes('--update')) {
    const update = await stream.checkUpdate(info.version);
    console.log('update:', JSON.stringify(update, null, 2));
  }
  process.exit(0);
})().catch((err) => {
  console.error('probe failed:', err);
  process.exit(1);
});
