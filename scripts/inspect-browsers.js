'use strict';

/**
 * Standalone check for the registry layer — no Electron needed.
 * Usage: node scripts/inspect-browsers.js
 */

const { detectBrowsers } = require('../src/main/browsers');
const { scanStartup, boostReadout } = require('../src/main/boost');

(async () => {
  const result = await detectBrowsers({ force: true });
  console.log(`default ProgId : ${result.defaultProgId || '(none)'}`);
  console.log(`default browser: ${result.defaultBrowserId || '(unmatched)'}`);
  console.log(`browsers       : ${result.browsers.length}`);
  for (const browser of result.browsers) {
    console.log([
      browser.isDefault ? '*' : ' ',
      browser.id.padEnd(12),
      browser.family.padEnd(9),
      String(browser.exePath).padEnd(70),
      browser.progIds.join(',') || '-',
    ].join(' '));
  }

  const startup = await scanStartup();
  console.log(`\nstartup entries: ${startup.total}`);
  for (const entry of startup.entries.slice(0, 12)) {
    console.log(` - [${entry.hive}/${entry.slot ?? ''}] ${entry.name}`);
  }

  const readout = await boostReadout();
  console.log('\nboost readout:', JSON.stringify(readout.hints ? {
    gameMode: readout.gameMode,
    hardwareGpuScheduling: readout.hardwareGpuScheduling,
    gameDvr: readout.gameDvr,
    appCapture: readout.appCapture,
  } : readout));
  process.exit(0);
})();
