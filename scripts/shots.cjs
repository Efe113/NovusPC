'use strict';

/**
 * Screenshot harness: `npm run shot [page...]`
 *
 * Boots the app once per page with --page=<id> and --shot=<file>, so the images are the
 * real rendered UI (including embedded tabs) rather than a mocked DOM.
 */

const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const electronBin = require('electron'); // from plain node this resolves to the exe path
const ROOT = path.join(__dirname, '..');
// 'palette' is not a route: it shoots the hub with the command palette open.
// 'omni' and 'list' are variants of the hub shot (suggestion panel / row view).
// 1.1.0 (madde 7): 'repair' is the new page that took everything Performans used to do.
const ALL = ['hub', 'browser', 'search', 'stream', 'boost', 'repair', 'disk', 'launcher', 'icons', 'settings', 'palette'];
const OVERLAYS = {
  palette: { route: 'hub', ui: ['--ui=palette'], set: [] },
  omni: { route: 'hub', ui: ['--ui=omni'], set: [] },
  list: { route: 'hub', ui: [], set: ['--set=hubView=list'] },
  // The dropdown shot is the proof that a popup is not swallowed by the native tab view.
  dropdown: { route: 'browser', ui: ['--ui=layoutmenu'], set: [] },
  // Junk cleaner confirmation dialog, armed. The harness never clicks the run button, so
  // no target is deleted while shooting this state. (1.1.0: the card lives on the Onar page now.)
  junk: { route: 'repair', ui: ['--ui=junkdialog'], set: [] },
  // Admin step (UAC) dialog, armed; again the run button is never clicked.
  uac: { route: 'repair', ui: ['--ui=uacdialog'], set: [] },
  // 1.1.0 (madde 7): the repair approval dialog with the "anladım" box ticked.
  repairdialog: { route: 'repair', ui: ['--ui=repairdialog'], set: [] },
  // 0.6.0: lower cards on the boost page + the disk map with a real scan.
  gpu: { route: 'boost', ui: ['--ui=gpu'], set: [] },
  profiles: { route: 'repair', ui: ['--ui=profiles'], set: [] },
  diskmap: { route: 'disk', ui: ['--ui=disk'], set: [] },
  engines: { route: 'settings', ui: ['--ui=engines'], set: [] },
  // 0.7.0: browser fullscreen (tab strip kept, sidebar hidden, peek button) + tab context menu.
  fullscreen: { route: 'browser', ui: ['--ui=fullscreen'], set: [] },
  // Same, with the peeked rail open: proves the native page steps aside for the sidebar.
  peek: { route: 'browser', ui: ['--ui=fullscreenpeek'], set: [] },
  tabmenu: { route: 'browser', ui: ['--ui=tabmenu'], set: [] },
  // 0.7.0: lower cards on the boost / disk / settings / launcher pages.
  netdiag: { route: 'boost', ui: ['--ui=netdiag'], set: [] },
  detect: { route: 'repair', ui: ['--ui=detect'], set: [] },
  health: { route: 'disk', ui: ['--ui=health'], set: [] },
  backup: { route: 'settings', ui: ['--ui=backup'], set: [] },
  games: { route: 'launcher', ui: ['--ui=games'], set: [] },
  // 0.8.0: the tray card, the weekly-report switch inside the scheduled clean card, and a
  // tab that lives in its own window (badge in the strip; the window itself stays hidden).
  tray: { route: 'settings', ui: ['--ui=tray'], set: [] },
  weekly: { route: 'repair', ui: ['--ui=weekly'], set: [] },
  detached: { route: 'browser', ui: ['--ui=detached'], set: [] },
  // 0.9.0: the update card with a source already filled in (in memory only, never saved),
  // the language card in the settings list, and the first-launch question.
  update: { route: 'launcher', ui: ['--ui=update'], set: ['--set=updateUrl=https://github.com/Efe113/NovusPC/releases/download/latest/latest.yml'] },
  lang: { route: 'settings', ui: ['--ui=lang'], set: [] },
  // Same card with the whole shell booted in English: `--set=` writes into the in-memory
  // settings before the window exists, so the dictionary, the sidebar and the native menu all
  // start in that language. The saved preference is never touched.
  langen: { route: 'settings', ui: ['--ui=lang'], set: ['--set=lang=en'] },
  langgate: { route: 'hub', ui: ['--ui=langgate'], set: [] },
  // 1.0.0: the Ayarlar card reporting the strip that will come back, and the update card with a
  // package parked for the quit path. Both states are seeded in memory by the harness (src/main/index.js).
  session: { route: 'settings', ui: ['--ui=session'], set: [] },
  updatequeued: { route: 'launcher', ui: ['--ui=updatequeued'], set: ['--set=updateUrl=https://github.com/Efe113/NovusPC/releases/download/latest/latest.yml'] },
  // 1.1.0: Tasarım Stüdyosu, reklam engelleyici and the volume booster. All three are low on the
  // settings page, so each needs its own frame instead of hiding behind the theme card.
  design: { route: 'settings', ui: ['--ui=design'], set: [] },
  adblock: { route: 'settings', ui: ['--ui=adblock'], set: [] },
  audio: { route: 'settings', ui: ['--ui=audio'], set: [] },
  /* 1.1.0 (madde 10): the redesigned disk page needs more than one frame. `--ui=disk` is the same real
     scan in every one of them; only the remembered view changes, and `--set=` overrides that
     preference in memory so the user's saved choice is never touched. */
  diskring: { route: 'disk', ui: ['--ui=disk'], set: ['--set=diskMapMode=rings'] },
  diskbars: { route: 'disk', ui: ['--ui=disk'], set: ['--set=diskMapMode=bars'] },
  eaters: { route: 'disk', ui: ['--ui=eaters'], set: [] },
  // 1.1.0 (madde 8): the security card at the foot of Onar, photographed idle — no layer is started.
  security: { route: 'repair', ui: ['--ui=security'], set: [] },
  // 1.2.0: the downloads panel over the browser page; the harness seeds a few history rows in
  // memory and opens the panel through the real toolbar button.
  downloads: { route: 'browser', ui: ['--ui=downloads'], set: [] },
  // 1.3.0: the F1 shortcuts dialog over the hub, the settings search narrowed to the adblock card,
  // the installed apps list on Onar and the ports card on Boost (both wait for their live scan).
  shortcuts: { route: 'hub', ui: ['--ui=shortcuts'], set: [] },
  setsearch: { route: 'settings', ui: ['--ui=setsearch'], set: [] },
  installed: { route: 'repair', ui: ['--ui=installed'], set: [] },
  ports: { route: 'boost', ui: ['--ui=ports'], set: [] },
  /* 1.4.0: sansür, gizli sekme ve notlar. İlki sayfanın yerine geçen uyarı kartını, ikincisi
     sekme menüsündeki "Bu sekmeyi sansürle" satırını, üçüncüsü şeritteki gizli işareti, dördüncüsü
     not panelini, beşincisi Ayarlar'daki sansür kartını (limit rozetleriyle) çeker. */
  censor: { route: 'browser', ui: ['--ui=censor'], set: [] },
  censormenu: { route: 'browser', ui: ['--ui=censormenu'], set: [] },
  private: { route: 'browser', ui: ['--ui=private'], set: [] },
  notes: { route: 'browser', ui: ['--ui=notes'], set: [] },
  censorcard: { route: 'settings', ui: ['--ui=censorcard'], set: [] },
  /* 1.4.5: +18. `adultgate` onay perdesini açar (kapı hâlâ kapalı, düğme basılamaz), `adult` ise
     kapıyı açık çeker — tercih yalnızca bellekte verilir, `--set=` diske hiçbir şey yazmaz. */
  adultgate: { route: 'hub', ui: ['--ui=adultgate'], set: ['--set=adultEngines=false'] },
  adult: { route: 'search', ui: ['--ui=adult'], set: ['--set=adultEngines=true'] },
};
// 'tabs' is not a route either: it shoots the browser page once per tab structure,
// so the five layouts can be reviewed side by side.
const TAB_LAYOUTS = ['pills', 'chrome', 'compact', 'vertical', 'switcher'];

const requested = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const overrides = process.argv.slice(2).filter((arg) => arg.startsWith('--set='));
const pages = requested.length ? requested.filter((page) => ALL.includes(page) || page === 'tabs' || OVERLAYS[page]) : ALL;
if (!pages.length) {
  console.error(`bilinen bir sayfa ver: ${[...ALL, 'tabs', ...Object.keys(OVERLAYS)].join(', ')}`);
  process.exit(2);
}

/** @returns {{route: string, ui: string[], set: string[], file: string, label: string}[]} */
function jobs() {
  const list = [];
  for (const page of pages) {
    if (page === 'tabs') {
      for (const layout of TAB_LAYOUTS) {
        list.push({
          label: `tabs:${layout}`,
          file: path.join('shots', `browser-${layout}.png`),
          route: 'browser',
          ui: [],
          set: [...overrides.filter((arg) => !arg.startsWith('--set=tabLayout=')), `--set=tabLayout=${layout}`],
        });
      }
      continue;
    }
    const overlay = OVERLAYS[page];
    list.push({
      label: page,
      file: path.join('shots', `${page}.png`),
      route: overlay ? overlay.route : page,
      ui: overlay ? overlay.ui : [],
      set: overlay ? [...overrides.filter((arg) => !arg.startsWith('--set=hubView=')), ...overlay.set] : overrides,
    });
  }
  return list;
}

const outDir = path.join(ROOT, 'shots');
fs.mkdirSync(outDir, { recursive: true });

if (!fs.existsSync(path.join(ROOT, 'dist', 'renderer', 'index.html'))) {
  console.error('dist/renderer yok — once: npm run build:renderer');
  process.exit(2);
}

let failures = 0;
for (const job of jobs()) {
  console.log(`\n--- ${job.label} → ${job.file}`);
  // Drop the previous image first: an existsSync() check on a stale file would
  // otherwise report success for a run that never wrote anything.
  fs.rmSync(path.join(ROOT, job.file), { force: true });
  const args = ['.', `--page=${job.route}`, `--shot=${job.file}`, ...job.ui, ...job.set];
  const res = spawnSync(electronBin, args, { cwd: ROOT, stdio: 'inherit' });
  if (res.status !== 0 || !fs.existsSync(path.join(ROOT, job.file))) {
    failures += 1;
    console.error(`  FAILED (exit ${res.status})`);
  }
}

const total = jobs().length;
console.log(`\n=== ${total - failures}/${total} screenshot written ===`);
process.exit(failures ? 1 : 0);
