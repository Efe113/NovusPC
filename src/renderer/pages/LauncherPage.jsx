import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useNovus } from '../lib/store';
import { navText, useT } from '../lib/i18n';
import { useRoute } from '../lib/router';
import { EVENTS, emit } from '../lib/bus';
import { cn } from '../lib/cn';
import { PAGES } from '../lib/nav';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import { Icon } from '../components/icons';
import { Kbd } from '../components/ui/misc';
import AppLauncher from '../components/AppLauncher';
import GamesLibrary from '../components/GamesLibrary';
import UpdateCard from '../components/UpdateCard';

/**
 * Quick launcher: everything reachable in one click from a cold window, plus the
 * keyboard map and what is still queued for the next release.
 */
export default function LauncherPage() {
  const t = useT();
  const { navigate } = useRoute();
  const { data, stream, settings, setSettings, refreshBrowsers, refreshStream, launchStream, focusStream, busy } = useNovus();

  const actions = useMemo(() => {
    const openTab = async () => {
      navigate('browser');
      const res = await api.tabs.create(settings.tabHome || 'about:blank');
      if (res?.error) toast.error(res.error);
    };

    return [
      {
        key: 'stream',
        icon: 'disc',
        title: 'Novus Stream',
        hint: !stream
          ? t('lch.streamChecking')
          : stream.installed
            ? (stream.running ? t('lch.streamRunning') : t('lch.streamVersion', { version: stream.version || '?' }))
            : t('lch.streamMissing'),
        tone: stream?.running ? 'success' : stream?.installed ? 'brand' : 'muted',
        run: async () => {
          if (!stream?.installed) return navigate('stream');
          if (stream.running) return focusStream();
          return launchStream();
        },
      },
      { key: 'link', icon: 'plus', title: t('lch.linkTitle'), hint: t('lch.linkHint'), run: () => { navigate('hub'); emit(EVENTS.addLink); } },
      { key: 'tab', icon: 'tab', title: t('lch.tabTitle'), hint: t('lch.tabHint'), run: openTab },
      { key: 'search', icon: 'search', title: t('lch.searchTitle'), hint: t('lch.searchHint'), run: () => navigate('search') },
      { key: 'browsers', icon: 'refresh', title: t('lch.browsersTitle'), hint: t('lch.browsersHint'), busy: busy.browsers, run: async () => { try { const res = await api.browsers.rescan(); toast.success(t('lch.browsersFound', { count: res?.browsers?.length ?? 0 })); } catch { toast.error(t('lch.scanFailed')); } await refreshBrowsers(true); } },
      { key: 'rescan', icon: 'scan', title: t('lch.streamCheck'), hint: t('lch.streamCheckHint'), busy: busy.stream, run: async () => { const info = await refreshStream(true); toast.info(info?.installed ? t('lch.streamFound', { version: info.version || '?' }) : t('lch.streamNotFound')); } },
      { key: 'boost', icon: 'gauge', title: t('lch.boostTitle'), hint: t('lch.boostHint'), run: () => navigate('boost') },
      { key: 'disk', icon: 'disk', title: t('lch.diskTitle'), hint: t('lch.diskHint'), run: () => navigate('disk') },
      { key: 'data', icon: 'folder', title: t('lch.dataTitle'), hint: data?.dataFile ?? 'novus-data.json', run: () => { if (data?.dataFile) api.sys.revealPath(data.dataFile); } },
      {
        key: 'theme',
        icon: settings.theme === 'light' ? 'moon' : 'sun',
        title: settings.theme === 'light' ? t('lch.themeDark') : t('lch.themeLight'),
        hint: t('lch.themeHint'),
        run: () => setSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' }),
      },
      { key: 'icons', icon: 'palette', title: t('lch.iconsTitle'), hint: t('lch.iconsHint'), run: () => navigate('icons') },
      { key: 'settings', icon: 'settings', title: t('lch.settingsTitle'), hint: t('lch.settingsHint'), run: () => navigate('settings') },
      { key: 'commands', icon: 'command', title: t('lch.commandsTitle'), hint: t('lch.commandsHint'), run: () => emit(EVENTS.palette) },
    ];
  }, [data, stream, settings, navigate, setSettings, refreshBrowsers, refreshStream, launchStream, focusStream, busy, t]);

  return (
    <div className="grid gap-4">
      <Card glass>
        <CardHeader>
          <span className="grid size-9 place-items-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/25">
            <Icon name="rocket" size={17} />
          </span>
          <div>
            <CardTitle>{t('lch.cardTitle')}</CardTitle>
            <CardDescription>
              {t('lch.cardDescA')} <Kbd>Ctrl</Kbd> <Kbd>K</Kbd> {t('lch.cardDescB')}
            </CardDescription>
          </div>
          <Button
            size="sm"
            variant="brand"
            className="ml-auto"
            onClick={async () => {
              if (!stream?.installed) return navigate('stream');
              if (stream.running) return focusStream();
              return launchStream();
            }}
          >
            <Icon name="play" size={14} />
            Novus Stream
          </Button>
        </CardHeader>
      </Card>

      <motion.div
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        initial="hidden"
        animate="shown"
        variants={{ shown: { transition: { staggerChildren: 0.028, delayChildren: 0.02 } } }}
      >
        {actions.map((action) => (
          <motion.div key={action.key} variants={{ hidden: { opacity: 0, y: 8 }, shown: { opacity: 1, y: 0 } }}>
            <button
              type="button"
              data-launch={action.key}
              onClick={() => action.run()}
              className={cn(
                'group flex h-full w-full items-start gap-3 rounded-xl bg-card p-3.5 text-left ring-1 ring-border/70',
                'transition-[transform,box-shadow,background] duration-200 hover:-translate-y-0.5 hover:bg-card/80 hover:ring-border',
                'outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
              )}
            >
              <span
                className={cn(
                  'grid size-9 shrink-0 place-items-center rounded-xl ring-1 transition-colors',
                  action.tone === 'success'
                    ? 'bg-success/15 text-success ring-success/25'
                    : action.tone === 'brand'
                      ? 'bg-primary/15 text-primary ring-primary/25'
                      : 'bg-muted/50 text-muted-foreground ring-border/60 group-hover:text-foreground',
                )}
              >
                <Icon name={action.busy ? 'loader' : action.icon} size={17} className={action.busy ? 'animate-spin' : ''} />
              </span>
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-[13.5px] font-medium">{action.title}</span>
                <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground" title={action.hint}>
                  {action.hint}
                </span>
              </span>
              <Icon name="arrow-up-right" size={14} className="ml-auto shrink-0 opacity-0 transition-opacity group-hover:opacity-70" />
            </button>
          </motion.div>
        ))}
      </motion.div>

      <AppLauncher />

      <UpdateCard />

      <GamesLibrary onMakeProfile={(game) => { toast.info(t('lch.profileToast', { name: game.name }), { description: t('lch.profileToastDesc') }); navigate('boost'); }} />

      <div className="grid gap-4 lg:grid-cols-[1fr_1.25fr]">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t('lch.keysTitle')}</CardTitle>
              <CardDescription>{t('lch.keysDesc')}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid gap-1">
            {[
              ['Ctrl K', t('lch.commandsTitle')],
              ['/', t('lch.keyFocusSearch')],
              ['Ctrl T', t('lch.keyNewTab')],
              ['Ctrl W', t('lch.keyCloseTab')],
              ['F5', t('lch.keyReloadTab')],
              ['Ctrl Shift D', t('lch.keyDetach')],
              ...PAGES.map((item, index) => [`Alt ${index + 1}`, navText(t, item)]),
            ].map(([keys, label]) => (
              <div key={keys} className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-[12.5px] odd:bg-muted/25">
                <span className="text-muted-foreground">{label}</span>
                <span className="ml-auto flex items-center gap-1">
                  {keys.split(' ').map((part) => <Kbd key={part}>{part}</Kbd>)}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t('lch.nextTitle')}</CardTitle>
              <CardDescription>{t('lch.nextDesc')}</CardDescription>
            </div>
            <Badge variant="muted" className="ml-auto">{pendingCount}/{ROADMAP.length}</Badge>
          </CardHeader>
          <CardContent className="grid gap-2">
            {ROADMAP.map((step, index) => (
              <motion.div
                key={step.key}
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.04 + index * 0.04 }}
                className="flex items-start gap-2.5 rounded-lg bg-muted/30 p-2.5 ring-1 ring-border/50"
              >
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-md bg-card text-[11px] font-semibold text-muted-foreground ring-1 ring-border/60">
                  {index + 1}
                </span>
                <div className="min-w-0 leading-tight">
                  <div className="text-[13px] font-medium">{t(`rd.${step.key}.title`)}</div>
                  <div className="mt-0.5 text-[11.5px] text-muted-foreground">{t(`rd.${step.key}.body`)}</div>
                </div>
                <Badge variant={step.done ? 'success' : 'warning'} className="ml-auto shrink-0">
                  {step.done ? t('lch.doneBadge') : t('lch.nextBadge')}
                </Badge>
              </motion.div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** Kept as data so the command palette and tests can read the same list; the words live in `rd.*`. */
export const ROADMAP = [
  { key: 'signing' },
  { key: 'mainTexts', done: true },
  { key: 'autostart', done: true },
  { key: 'backupDiff', done: true },
  { key: 'narrowLayout', done: true },
];

/** How many roadmap lines are still waiting; the card badge is honest about it. */
export const pendingCount = ROADMAP.filter((step) => !step.done).length;
