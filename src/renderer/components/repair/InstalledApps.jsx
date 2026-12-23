import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { fmtBytes, fmtCount, fmtDay, localeTag } from '../../lib/format';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Tooltip } from '../ui/controls';
import { Dialog, DialogBody, DialogContent } from '../ui/dialog';
import { Select } from '../ui/select';
import { EmptyState, Skeleton } from '../ui/misc';

const PAGE = 14;
const SORTS = ['name', 'size', 'date'];

/**
 * Installed apps manager (1.3.0).
 *
 * Rows come from the registry uninstall keys (src/main/installed.js), cached for a minute in
 * the main process. Uninstalling never sends a command from here: only the scanned id and
 * `confirm: true` are passed, and the main process re-reads the command from its own registry
 * map and launches it in a separate window. The list is left alone until the user refreshes,
 * because the uninstaller may take a while and ask its own questions.
 */
export default function InstalledApps() {
  const t = useT();
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('name');
  const [limit, setLimit] = useState(PAGE);
  const [confirmApp, setConfirmApp] = useState(null);
  const [uninstalling, setUninstalling] = useState(false);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    const next = await api.installed.list(force).catch(() => null);
    if (next) setList(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const sortOptions = useMemo(() => [
    { value: 'name', label: t('ins.sortName') },
    { value: 'size', label: t('ins.sortSize') },
    { value: 'date', label: t('ins.sortDate') },
  ], [t]);

  const apps = list?.items ?? [];
  const filtered = useMemo(() => {
    const tag = localeTag();
    const needle = query.trim().toLocaleLowerCase(tag);
    let rows = apps;
    if (needle) {
      rows = rows.filter((app) => `${app.name} ${app.version ?? ''} ${app.publisher ?? ''}`.toLocaleLowerCase(tag).includes(needle));
    }
    const sorted = [...rows];
    if (sort === 'size') sorted.sort((a, b) => (b.sizeKb || 0) - (a.sizeKb || 0) || a.name.localeCompare(b.name, tag));
    else if (sort === 'date') sorted.sort((a, b) => String(b.installDate || '').localeCompare(String(a.installDate || '')) || a.name.localeCompare(b.name, tag));
    else sorted.sort((a, b) => a.name.localeCompare(b.name, tag) || String(a.version || '').localeCompare(String(b.version || ''), tag));
    return sorted;
  }, [apps, query, sort]);
  const shown = filtered.slice(0, limit);

  const subline = (app) => [app.version ? t('ins.version', { version: app.version }) : null, app.publisher].filter(Boolean).join(' · ') || '–';
  const installedOn = (iso) => {
    if (!iso) return '–';
    const ms = Date.parse(`${iso}T00:00:00`);
    return Number.isFinite(ms) ? fmtDay(ms) : iso;
  };

  const uninstall = async () => {
    if (!confirmApp || uninstalling) return;
    setUninstalling(true);
    const target = confirmApp;
    const res = await api.installed.uninstall(target.id, true).catch((err) => ({ error: String(err?.message ?? err) }));
    setUninstalling(false);
    setConfirmApp(null);
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    toast.success(t('ins.startedToast', { name: target.name }), { description: t('ins.startedHint') });
  };

  return (
    <Card data-installed-list>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="package" size={15} />
        </span>
        <div>
          <CardTitle>{t('ins.title')}</CardTitle>
          <CardDescription>{t('ins.desc')}</CardDescription>
        </div>
        <CardAction className="flex items-center gap-2">
          <Input
            data-installed-search
            value={query}
            onChange={(event) => { setQuery(event.target.value); setLimit(PAGE); }}
            placeholder={t('ins.searchPlaceholder')}
            className="h-8 w-36 text-[12.5px] sm:w-44"
          />
          <Button size="sm" variant="surface" data-installed-refresh onClick={() => load(true)} disabled={loading}>
            <Icon name={loading ? 'loader' : 'refresh'} size={14} className={loading ? 'animate-spin' : ''} />
            {t('ins.refresh')}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-2">
        {!list ? (
          <div className="grid gap-1.5 md:grid-cols-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : shown.length ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                marker="ins-sort"
                ariaLabel={t('ins.sortAria')}
                triggerTitle={t('ins.sortAria')}
                triggerIcon="list"
                value={sort}
                onChange={(value) => { setSort(SORTS.includes(value) ? value : 'name'); setLimit(PAGE); }}
                options={sortOptions}
                width="trigger"
                className="h-8 min-w-[150px] px-2 text-[12px]"
              />
              <Badge variant="muted" data-installed-count className="tabular-nums">
                {t('ins.count', { count: fmtCount(list.total) })}
              </Badge>
            </div>
            <div className="grid grid-cols-1 gap-1.5 xl:grid-cols-2">
              {shown.map((app) => (
                <div
                  key={app.id}
                  data-installed-row={app.id}
                  data-installed-name={app.name}
                  className="flex min-w-0 items-center gap-2.5 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/40"
                >
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="truncate text-[13px]" title={app.name}>{app.name}</div>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground" title={subline(app)}>{subline(app)}</div>
                  </div>
                  <div className="hidden shrink-0 text-right text-[11px] leading-tight text-muted-foreground sm:grid">
                    <span className="tabular-nums">{installedOn(app.installDate)}</span>
                    <span className="tabular-nums">{app.sizeKb > 0 ? fmtBytes(app.sizeKb * 1024) : '–'}</span>
                  </div>
                  <Badge variant={app.scope === 'user' ? 'info' : 'muted'}>{t(`ins.scope.${app.scope === 'user' ? 'user' : 'machine'}`)}</Badge>
                  <Tooltip content={app.uninstallable ? t('ins.uninstallTip', { name: app.name }) : t('ins.noCommand')}>
                    <span className="inline-flex">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        data-installed-uninstall={app.id}
                        disabled={!app.uninstallable || uninstalling}
                        onClick={() => setConfirmApp(app)}
                        aria-label={t('ins.uninstallTip', { name: app.name })}
                        className="hover:bg-destructive/20 hover:text-destructive"
                      >
                        <Icon name="trash" size={14} />
                      </Button>
                    </span>
                  </Tooltip>
                </div>
              ))}
            </div>
            {filtered.length > shown.length ? (
              <Button size="sm" variant="ghost" className="w-full" onClick={() => setLimit((value) => value + PAGE)} data-installed-more>
                <Icon name="list" size={14} />
                {t('ins.more', { count: filtered.length - shown.length })}
              </Button>
            ) : null}
            <p className="text-[11px] leading-4 text-muted-foreground/80" data-installed-note>
              {t('ins.listedNote', { shown: filtered.length, total: list.total })}
            </p>
          </>
        ) : (
          <EmptyState
            icon="package"
            title={query ? t('ins.noMatch') : t('ins.empty')}
            hint={query ? t('ins.noMatchHint') : t('ins.emptyHint')}
          />
        )}
      </CardContent>

      <Dialog open={Boolean(confirmApp)} onOpenChange={(open) => { if (!open && !uninstalling) setConfirmApp(null); }}>
        <DialogContent
          title={t('ins.dialogTitle')}
          description={t('ins.dialogDesc')}
          width="max-w-md"
          data-installed-dialog
          footer={(
            <>
              <Button size="sm" variant="ghost" onClick={() => setConfirmApp(null)} disabled={uninstalling}>{t('common.cancel')}</Button>
              <Button size="sm" variant="destructive" onClick={uninstall} disabled={uninstalling} data-installed-confirm>
                <Icon name={uninstalling ? 'loader' : 'trash'} size={14} className={uninstalling ? 'animate-spin' : ''} />
                {t('ins.uninstall')}
              </Button>
            </>
          )}
        >
          <DialogBody className="grid gap-2 text-[13px]">
            {confirmApp ? (
              <>
                <div className="flex items-center gap-2.5 rounded-lg bg-muted/40 px-3 py-2 ring-1 ring-border/50">
                  <Icon name="package" size={16} className="text-destructive" />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate font-medium">{confirmApp.name}</div>
                    <div className="truncate text-[11.5px] text-muted-foreground">{subline(confirmApp)}</div>
                  </div>
                  <Badge variant="destructive" className="ml-auto">{t('ins.willUninstall')}</Badge>
                </div>
                <p className="text-[12.5px] text-muted-foreground">{t('ins.dialogNote')}</p>
              </>
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
