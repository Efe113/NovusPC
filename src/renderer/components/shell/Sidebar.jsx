import { motion } from 'framer-motion';
import { NAV_GROUPS, PAGES } from '../../lib/nav';
import { navGroupText, navText, useT } from '../../lib/i18n';
import { useNovus } from '../../lib/store';
import { sidebarWidth } from '../../lib/design';
import { useRoute } from '../../lib/router';
import { fmtBytes, fmtDuration, pct } from '../../lib/format';
import { cn } from '../../lib/cn';
import { Icon, NovusMark, StreamMark } from '../icons';
import { Kbd, StatusDot } from '../ui/misc';
import { Tooltip } from '../ui/controls';

/**
 * Left rail: identity, routes, and the two things worth glancing at without
 * changing page — live RAM pressure and whether Novus Stream is up.
 *
 * It collapses to an icon-only strip (Alt+B or the chevron in the header) for
 * small screens and for reading-heavy pages. The choice is persisted, so the
 * window keeps the shape the user last agreed to.
 *
 * In browser fullscreen the shell renders this same rail inside a temporary peek
 * overlay and passes `onNavigate`, so any route change also exits fullscreen. That
 * overlay gets `forceExpanded`: an icon strip floating over the page is worth little.
 *
 * Every word here is dictionary copy (0.9.0), which is also why the collapsed rail keeps its
 * tooltips: once the labels are gone they are the only translation a user can read.
 */
export default function Sidebar({ onOpenPalette, onNavigate, forceExpanded }) {
  const t = useT();
  const { page, navigate: goRoute } = useRoute();
  const navigate = onNavigate ?? goRoute;
  const { stats, stream, data, settings, setSettings } = useNovus();
  const collapsed = !forceExpanded && Boolean(settings.sidebarCollapsed);
  const memPercent = stats?.memory?.percent ?? 0;
  const tone = memPercent > 88 ? 'danger' : memPercent > 72 ? 'warn' : 'success';

  const streamTone = !stream ? 'muted' : stream.running ? 'success' : stream.installed ? 'info' : 'warn';
  const streamLabel = !stream
    ? t('sidebar.stream.checking')
    : stream.running
      ? t('sidebar.stream.running')
      : stream.installed
        ? t('sidebar.stream.installed', { version: stream.version || '?' })
        : t('sidebar.stream.missing');

  const toggleCollapsed = () => setSettings({ sidebarCollapsed: !collapsed });

  return (
    <motion.aside
      initial={false}
      animate={{ width: sidebarWidth(settings.design, collapsed) }}
      transition={{ type: 'spring', stiffness: 420, damping: 38 }}
      data-sidebar={collapsed ? 'collapsed' : 'expanded'}
      className="relative z-20 flex h-full shrink-0 flex-col overflow-hidden border-r border-border/70 bg-card/45"
    >
      <div className={cn('flex items-center gap-3 px-3 py-4', collapsed && 'justify-center px-2')}>
        <NovusMark size={34} />
        {!collapsed ? (
          <>
            <div className="min-w-0 leading-tight">
              <div className="brand-text text-[17px] font-bold tracking-[-0.02em]">Novus</div>
              <div className="truncate text-[11px] text-muted-foreground">
                {t('app.tagline')} · v{data?.appVersion ?? '0.2'}
              </div>
            </div>
            <Tooltip content={`${t('sidebar.collapse')} · Alt+B`}>
              <button
                type="button"
                onClick={toggleCollapsed}
                aria-label={t('sidebar.collapse')}
                className="ml-auto grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <Icon name="chevron-left" size={15} />
              </button>
            </Tooltip>
          </>
        ) : null}
      </div>

      {collapsed ? (
        <button
          type="button"
          onClick={toggleCollapsed}
          data-sidebar-expand
          aria-label={t('sidebar.expand')}
          title={`${t('sidebar.expand')} · Alt+B`}
          className="mx-auto mb-1 grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <Icon name="chevron-right" size={15} />
        </button>
      ) : null}

      <nav className="scrollbar-thin flex-1 overflow-y-auto overflow-x-hidden px-2 pb-2">
        {NAV_GROUPS.map((group) => (
          <div key={group} className="mb-1.5">
            {collapsed ? (
              <div className="mx-2 my-2 h-px bg-border/60" />
            ) : (
              <div data-nav-label className="px-2 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/70">
                {navGroupText(t, group)}
              </div>
            )}
            {PAGES.filter((item) => item.group === group).map((item) => {
              const index = PAGES.indexOf(item) + 1;
              const active = page === item.id;
              const label = navText(t, item, 'title');
              const showStreamDot = item.id === 'stream' && stream?.installed;
              const body = (
                <button
                  key={item.id}
                  type="button"
                  data-nav={item.id}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => navigate(item.id)}
                  className={cn(
                    'group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13.5px]',
                    'transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                    active ? 'font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/45 hover:text-foreground',
                    collapsed && 'justify-center px-0',
                  )}
                >
                  {active ? (
                    <motion.span
                      layoutId="nav-active"
                      transition={{ type: 'spring', stiffness: 460, damping: 38 }}
                      className="absolute inset-0 rounded-lg bg-accent/70 ring-1 ring-border/80"
                    />
                  ) : null}
                  <span className={cn('relative grid size-6 shrink-0 place-items-center', active && 'text-primary')}>
                    <Icon name={item.icon} size={16} />
                  </span>
                  {!collapsed ? (
                    <>
                      <span className="relative truncate">{label}</span>
                      <span className="relative ml-auto">
                        {showStreamDot ? (
                          <StatusDot tone={streamTone} pulse={stream.running} />
                        ) : (
                          <Kbd className="opacity-0 transition-opacity group-hover:opacity-100">{index}</Kbd>
                        )}
                      </span>
                    </>
                  ) : showStreamDot ? (
                    <span className="absolute right-1.5 top-1.5">
                      <StatusDot tone={streamTone} pulse={stream.running} />
                    </span>
                  ) : null}
                </button>
              );

              // Collapsed: the label only exists in the tooltip, so it has to be
              // reachable from the keyboard too (focus opens a Radix tooltip).
              return collapsed
                ? <Tooltip key={item.id} content={`${label} · Alt+${index}`} side="right">{body}</Tooltip>
                : body;
            })}
          </div>
        ))}

        {collapsed ? (
          <Tooltip content={`${t('sidebar.palette')} · Ctrl+K`} side="right">
            <button
              type="button"
              onClick={onOpenPalette}
              aria-label={t('sidebar.palette')}
              className="mt-1 grid size-9 w-full place-items-center rounded-lg border border-dashed border-border/70 text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
            >
              <Icon name="command" size={15} />
            </button>
          </Tooltip>
        ) : (
          <button
            type="button"
            onClick={onOpenPalette}
            className="mt-1 flex w-full items-center gap-2.5 rounded-lg border border-dashed border-border/70 px-2.5 py-2 text-[13px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <Icon name="command" size={15} />
            {t('sidebar.palette')}
            <Kbd className="ml-auto">Ctrl K</Kbd>
          </button>
        )}
      </nav>

      <div className={cn('grid gap-2 border-t border-border/70 p-3', collapsed && 'px-2')}>
        <Tooltip content={collapsed ? `RAM %${memPercent} · ${fmtBytes(stats?.memory?.used)} / ${fmtBytes(stats?.memory?.total)}` : null} side="right">
          {collapsed ? (
            <button
              type="button"
              onClick={() => navigate('boost')}
              aria-label={t('sidebar.goPerformance')}
              className="mx-auto grid w-full place-items-center gap-1 rounded-lg bg-muted/40 py-2 ring-1 ring-border/60 transition-colors hover:bg-accent/50"
            >
              <Icon name="ram" size={14} className="text-muted-foreground" />
              <span className={cn('text-[10.5px] font-medium tabular-nums', tone === 'danger' ? 'text-destructive' : tone === 'warn' ? 'text-warning' : 'text-foreground')}>
                %{memPercent}
              </span>
            </button>
          ) : (
            <div className="rounded-lg bg-muted/40 p-2.5 ring-1 ring-border/60">
              <div className="mb-1.5 flex items-center gap-2 text-[11.5px] text-muted-foreground">
                <Icon name="ram" size={14} />
                <span className="font-medium text-foreground">RAM</span>
                <span className="ml-auto tabular-nums">%{memPercent}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-border/60">
                <motion.div
                  initial={false}
                  animate={{ width: `${pct(memPercent, 100)}%` }}
                  transition={{ type: 'spring', stiffness: 160, damping: 26 }}
                  className={cn(
                    'h-full rounded-full',
                    tone === 'danger' ? 'bg-destructive' : tone === 'warn' ? 'bg-warning' : 'brand-gradient',
                  )}
                />
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Icon name="cpu" size={12} />
                {stats?.cpu?.cores ?? '–'} {t('sidebar.cores')}
                <span className="mx-1 opacity-50">·</span>
                <Icon name="timer" size={12} />
                {stats?.uptimeSeconds ? fmtDuration(stats.uptimeSeconds) : '–'}
              </div>
            </div>
          )}
        </Tooltip>

        <Tooltip content={collapsed ? `Novus Stream · ${streamLabel}` : null} side="right">
          <button
            type="button"
            onClick={() => navigate('stream')}
            className={cn('relative flex items-center gap-2.5 rounded-lg bg-muted/30 px-2.5 py-2 text-left ring-1 ring-border/60 transition-colors hover:bg-accent/50', collapsed && 'justify-center px-0')}
          >
            <StreamMark size={22} />
            {!collapsed ? (
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-[12.5px] font-medium">Novus Stream</span>
                <span className="block truncate text-[11px] text-muted-foreground">{streamLabel}</span>
              </span>
            ) : null}
            <StatusDot tone={streamTone} pulse={Boolean(stream?.running)} className={collapsed ? 'absolute right-1.5 top-1.5' : 'ml-auto'} />
          </button>
        </Tooltip>
      </div>
    </motion.aside>
  );
}
