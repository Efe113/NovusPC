import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Component, useEffect } from 'react';
import { Toaster as Sonner } from 'sonner';
import { bridgeMissing } from './lib/api';
import { applyDesign, motionDisabled, routeFadeOn, toastPosition } from './lib/design';
import { setLang, tNow } from './lib/i18n';
import { NovusProvider, useNovus } from './lib/store';
import { RouterProvider, useRoute } from './lib/router';
import { TooltipProvider } from './components/ui/controls';
import { Icon } from './components/icons';
import { Button } from './components/ui/button';
import AppShell from './components/shell/AppShell';
import { AdultGate } from './components/shell/AdultControl';
import LanguageGate from './components/LanguageGate';
import HubPage from './pages/HubPage';
import BrowserPage from './pages/BrowserPage';
import SearchPage from './pages/SearchPage';
import StreamPage from './pages/StreamPage';
import BoostPage from './pages/BoostPage';
import RepairPage from './pages/RepairPage';
import DiskPage from './pages/DiskPage';
import LauncherPage from './pages/LauncherPage';
import IconsPage from './pages/IconsPage';
import SettingsPage from './pages/SettingsPage';

const VIEWS = {
  hub: HubPage,
  browser: BrowserPage,
  search: SearchPage,
  stream: StreamPage,
  boost: BoostPage,
  repair: RepairPage,
  disk: DiskPage,
  launcher: LauncherPage,
  icons: IconsPage,
  settings: SettingsPage,
};

/** The embedded-tab page must not scroll — the native view owns that rectangle. */
const SCROLLING = 'scrollbar-thin h-full overflow-y-auto px-5 pt-4 pb-8';
const FULL_BLEED = 'h-full overflow-hidden';

function RouteView() {
  const { page } = useRoute();
  const { settings } = useNovus();
  const View = VIEWS[page] ?? HubPage;
  const fullBleed = page === 'browser';
  /* The studio can switch the page cross-fade off entirely; `false` makes framer-motion mount and
     unmount without a frame of animation, which is also what the native tab rectangle wants. */
  const fade = routeFadeOn(settings.design);
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.section
        key={page}
        initial={fade ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        exit={fade ? { opacity: 0, y: -6 } : false}
        transition={{ duration: 0.17, ease: [0.22, 1, 0.36, 1] }}
        className={fullBleed ? FULL_BLEED : SCROLLING}
        data-view={page}
      >
        <View />
      </motion.section>
    </AnimatePresence>
  );
}

function BridgeWarning() {
  if (!bridgeMissing) return null;
  return (
    <div className="fixed bottom-3 left-1/2 z-[80] -translate-x-1/2 rounded-lg bg-destructive/90 px-3 py-2 text-[12.5px] text-destructive-foreground shadow-lg">
      {tNow('bridge.warn')}
    </div>
  );
}

/**
 * A crash used to leave a silent blank window. This keeps the failure visible and
 * gives the one action that actually helps: reload the interface.
 */
class ShellErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="grid h-screen place-items-center p-8">
        <div className="max-w-md rounded-2xl bg-card p-6 ring-1 ring-border">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-lg bg-destructive/15 text-destructive">
              <Icon name="alert" size={18} />
            </span>
            <h1 className="text-[16px] font-semibold">{tNow('crash.title')}</h1>
          </div>
          <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
            {tNow('crash.desc')}
          </p>
          <pre className="scrollbar-thin mt-3 max-h-28 overflow-auto rounded-lg bg-muted/40 p-2.5 text-[11.5px] text-muted-foreground">
            {String(error?.message ?? error)}
          </pre>
          <div className="mt-4 flex items-center gap-2">
            <Button variant="brand" size="sm" onClick={() => window.location.reload()}>{tNow('crash.reload')}</Button>
            <Button variant="ghost" size="sm" onClick={() => this.setState({ error: null })}>{tNow('common.retry')}</Button>
          </div>
        </div>
      </div>
    );
  }
}

export default function App() {
  return (
    <ShellErrorBoundary>
      <NovusProvider>
        <RouterProvider>
          <ThemeSync />
          <DesignSync />
          <LangSync />
          <MotionLayer>
            <TooltipProvider>
              <AppShell>
                <RouteView />
              </AppShell>
              <BridgeWarning />
              <Notifications />
              <LanguageGate />
              <AdultGate />
            </TooltipProvider>
          </MotionLayer>
        </RouterProvider>
      </NovusProvider>
    </ShellErrorBoundary>
  );
}

/**
 * CSS already kills animations under "reduce motion" and under the studio's own switch; this covers
 * the springs and layout animations that framer-motion runs in JavaScript. It has to sit inside the
 * provider, because the switch is persisted data.
 */
function MotionLayer({ children }) {
  const { settings } = useNovus();
  return <MotionConfig reducedMotion={motionDisabled(settings.design) ? 'always' : 'user'}>{children}</MotionConfig>;
}

/**
 * Toast placement is a stacking problem, not a taste one: the embedded pages are native
 * child windows, so a bottom-right toast on the browser route would sit under the page
 * and never be seen. That route moves them to the app chrome instead.
 */
function Notifications() {
  const { page } = useRoute();
  const { settings } = useNovus();
  return (
    <Sonner
      position={toastPosition(settings.design, page === 'browser')}
      closeButton
      richColors
      gap={8}
      toastOptions={{ duration: 2800, style: { fontSize: '13px' } }}
    />
  );
}

/**
 * The Design Studio's whole half-life: push the persisted token map onto <html> as `--ds-*`
 * variables and `data-*` attributes. Synchronous inside the effect, so a knob change is on screen
 * in the same frame as the state update that wrote it.
 */
function DesignSync() {
  const { settings } = useNovus();
  useEffect(() => { applyDesign(settings.design); }, [settings.design]);
  return null;
}

/** Applies the persisted theme to <html> so the token set actually switches. */
function ThemeSync() {
  const { settings } = useNovus();
  useEffect(() => {
    const light = settings.theme === 'light';
    document.documentElement.classList.toggle('dark', !light);
    document.documentElement.style.colorScheme = light ? 'light' : 'dark';
  }, [settings.theme]);
  return null;
}

/**
 * The single place the persisted language crosses into the dictionary layer (0.9.0).
 * `lib/i18n` keeps its own marker instead of reading this context, because the store uses
 * `translate` for its toasts — a provider here, not a circular import.
 */
function LangSync() {
  const { settings } = useNovus();
  useEffect(() => { setLang(settings.lang); }, [settings.lang]);
  return null;
}
