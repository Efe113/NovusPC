import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import { useNovus } from '../lib/store';
import { EVENTS, listen } from '../lib/bus';
import { cn } from '../lib/cn';
import { useT } from '../lib/i18n';
import { localeTag } from '../lib/format';
import LinkCard, { LinkRow, reorderLinks } from '../components/hub/LinkCard';
import { LinkEditor, OpenInChooser } from '../components/hub/LinkDialogs';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Icon } from '../components/icons';
import { Dialog, DialogContent } from '../components/ui/dialog';
import { EmptyState, SectionTitle } from '../components/ui/misc';
import { Tooltip } from '../components/ui/controls';
import { Card } from '../components/ui/card';

/**
 * Link Hub — the home surface. Real brand logos, group filters, drag reorder and
 * a per-link browser choice, all backed by the persisted store.
 */
export default function HubPage() {
  const t = useT();
  const { links, browsers, settings, setSettings, openLink, removeLink, toggleFavorite, refreshData } = useNovus();
  const [filter, setFilter] = useState('');
  const [group, setGroup] = useState('all');
  const [editing, setEditing] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [chooser, setChooser] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const view = settings.hubView === 'list' ? 'list' : 'grid';

  useEffect(() => listen(EVENTS.addLink, () => {
    setEditing(null);
    setEditorOpen(true);
  }), []);

  const groups = useMemo(() => {
    /* User-typed group names are data and stay untouched; only the two built-in chips and
       the label for an ungrouped link come from the dictionary. */
    const generic = t('hub.defaultGroup');
    const names = [...new Set(links.map((link) => link.group || generic))].sort((a, b) => a.localeCompare(b, localeTag()));
    return [
      { id: 'all', label: t('hub.groupAll') },
      { id: 'fav', label: t('hub.groupFav') },
      ...names.map((name) => ({ id: name, label: name })),
    ];
  }, [links, t]);

  const visible = useMemo(() => {
    const generic = t('hub.defaultGroup');
    const needle = filter.trim().toLocaleLowerCase(localeTag());
    return links
      .filter((link) => {
        if (group === 'fav' && !link.favorite) return false;
        if (group !== 'all' && group !== 'fav' && (link.group || generic) !== group) return false;
        if (!needle) return true;
        return [link.title, link.url, link.group, ...(link.tags ?? [])]
          .join(' ')
          .toLocaleLowerCase(localeTag())
          .includes(needle);
      })
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [links, filter, group, t]);

  const stats = useMemo(() => {
    const opened = links.reduce((sum, link) => sum + (link.openCount ?? 0), 0);
    const favourite = links.filter((link) => link.favorite).length;
    const top = [...links].sort((a, b) => (b.openCount ?? 0) - (a.openCount ?? 0))[0];
    return { total: links.length, favourite, opened, top };
  }, [links]);

  const handleOpen = async (link) => {
    const res = await openLink(link, settings.clickOpensEmbedded ? { target: 'embedded' } : {});
    if (res?.embedded) toast.success(t('hub.openedEmbedded'));
  };

  // Same props for both view modes, so switching never changes behaviour.
  // `key` stays in the JSX — spreading it into a component warns on React 19.
  const cardProps = (link, index) => ({
    link,
    index,
    browsers,
    onOpen: handleOpen,
    onEdit: (target, mode) => {
      if (mode === 'choose') setChooser(target);
      else {
        setEditing(target);
        setEditorOpen(true);
      }
    },
    onDelete: (target) => setConfirm(target),
    onToggleFavorite: (id) => toggleFavorite(id),
    onDropBefore: (from, to) => reorderLinks(links, from, to, refreshData),
  });

  // Page-local shortcut: V flips card/list, F jumps to the filter box.
  useEffect(() => {
    const onKey = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (/input|textarea/i.test(String(event.target?.tagName))) return;
      if (event.key.toLowerCase() === 'v') {
        event.preventDefault();
        setSettings({ hubView: view === 'grid' ? 'list' : 'grid' });
      } else if (event.key.toLowerCase() === 'f') {
        event.preventDefault();
        document.querySelector('[data-hub-filter]')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, setSettings]);

  return (
    <div className="grid gap-4" data-hub-view={view}>
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-4">
          {[
            { icon: 'link', label: t('hub.statLinks'), value: stats.total },
            { icon: 'star', label: t('hub.statFav'), value: stats.favourite },
            { icon: 'history', label: t('hub.statOpened'), value: stats.opened },
            { icon: 'trending-up', label: t('hub.statTop'), value: stats.top?.title ?? '–', wide: true },
            { icon: 'window', label: t('hub.statBrowsers'), value: browsers.length },
          ].map((item) => (
            <div key={item.label} className="flex items-center gap-2.5">
              <span className="grid size-8 place-items-center rounded-lg bg-muted/50 text-muted-foreground ring-1 ring-border/60">
                <Icon name={item.icon} size={15} />
              </span>
              <div className="leading-tight">
                <div className={cn('text-[15px] font-semibold', item.wide && 'text-[13px]')}>{item.value}</div>
                <div className="text-[11px] text-muted-foreground">{item.label}</div>
              </div>
            </div>
          ))}
          <div className="ml-auto flex items-center gap-2">
            <Button variant="surface" size="sm" onClick={() => { setEditing(null); setEditorOpen(true); }} data-hub-add>
              <Icon name="plus" size={15} />
              {t('hub.addLink')}
            </Button>
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1 sm:max-w-[340px]">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
            <Icon name="filter" size={14} />
          </span>
          <Input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t('hub.filterPlaceholder')}
            className="h-9 pl-9"
            data-hub-filter
          />
        </div>
        <div className="scrollbar-thin flex flex-1 items-center gap-1.5 overflow-x-auto">
          {groups.map((name) => (
            <button
              key={name.id}
              type="button"
              onClick={() => setGroup(name.id)}
              className={cn(
                'shrink-0 rounded-full border px-2.5 py-1 text-[12.5px] transition-colors',
                group === name.id
                  ? 'border-primary/50 bg-primary/15 text-foreground'
                  : 'border-border/60 text-muted-foreground hover:border-border hover:text-foreground',
              )}
            >
              {name.label}
            </button>
          ))}
          <span className="ml-auto shrink-0 text-[11.5px] text-muted-foreground sm:hidden">{t('hub.cardCount', { count: visible.length })}</span>
        </div>

        {/* Two different reading jobs: scanning brands vs. scanning names. */}
        <Tooltip content={view === 'grid' ? t('hub.toList') : t('hub.toGrid')}>
          <div className="flex shrink-0 items-center rounded-lg bg-secondary/60 p-0.5 ring-1 ring-border/70">
            {[
              { key: 'grid', icon: 'grid', label: t('hub.viewGrid') },
              { key: 'list', icon: 'list', label: t('hub.viewList') },
            ].map((option) => (
              <button
                key={option.key}
                type="button"
                data-hub-mode={option.key}
                aria-pressed={view === option.key}
                aria-label={t('hub.viewAria', { name: option.label })}
                title={t('hub.viewTip', { name: option.label })}
                onClick={() => view !== option.key && setSettings({ hubView: option.key })}
                className={cn(
                  'relative grid size-7 place-items-center rounded-md transition-colors',
                  view === option.key ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {view === option.key ? (
                  <motion.span layoutId="hub-view-pill" transition={{ type: 'spring', stiffness: 440, damping: 36 }} className="absolute inset-0 rounded-md bg-accent ring-1 ring-border/80" />
                ) : null}
                <Icon name={option.icon} size={14} className="relative" />
              </button>
            ))}
          </div>
        </Tooltip>
      </div>

      {!visible.length ? (
        <EmptyState
          icon={filter ? 'search-x' : 'link'}
          title={filter ? t('hub.noMatch') : t('hub.noLinks')}
          hint={filter ? t('hub.noMatchHint') : t('hub.noLinksHint')}
          action={
            filter ? (
              <Button variant="soft" size="sm" onClick={() => { setFilter(''); setGroup('all'); }}>{t('hub.clearFilter')}</Button>
            ) : (
              <Button variant="brand" size="sm" onClick={() => { setEditing(null); setEditorOpen(true); }}>
                <Icon name="plus" size={15} />{t('hub.addFirst')}
              </Button>
            )
          }
        />
      ) : view === 'list' ? (
        <motion.div layout data-hub-container="list" className="flex flex-col gap-1.5">
          <AnimatePresence mode="popLayout" initial={false}>
            {visible.map((link, index) => <LinkRow key={link.id} {...cardProps(link, index)} />)}
          </AnimatePresence>
        </motion.div>
      ) : (
        <motion.div layout data-hub-container="grid" className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-3">
          <AnimatePresence mode="popLayout" initial={false}>
            {visible.map((link, index) => <LinkCard key={link.id} {...cardProps(link, index)} />)}
          </AnimatePresence>
        </motion.div>
      )}

      {links.length ? (
        <SectionTitle
          icon="info"
          title={t('hub.howTitle')}
          hint={t('hub.howHint')}
        />
      ) : null}

      <LinkEditor open={editorOpen} onOpenChange={setEditorOpen} link={editing} />
      <OpenInChooser open={Boolean(chooser)} onOpenChange={(next) => (next ? null : setChooser(null))} link={chooser} />

      {confirm ? (
        <ConfirmDelete link={confirm} onClose={() => setConfirm(null)} onConfirm={async () => { await removeLink(confirm.id); setConfirm(null); }} />
      ) : null}
    </div>
  );
}

/** Delete confirmation lives in its own dialog so the undo toast stays reachable. */
function ConfirmDelete({ link, onClose, onConfirm }) {
  const t = useT();
  return (
    <Dialog open onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent
        width="max-w-sm"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
            <Button variant="destructive" onClick={onConfirm}>
              <Icon name="trash" size={15} />
              {t('hub.delete')}
            </Button>
          </>
        }
      >
        <div className="flex items-start gap-3 p-5">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-destructive/15 text-destructive">
            <Icon name="trash" size={17} />
          </span>
          <div className="leading-tight">
            <h3 className="text-[15px] font-semibold">{t('hub.confirmTitle')}</h3>
            <p className="mt-1 text-[12.5px] text-muted-foreground">{t('hub.confirmBody', { title: link.title })}</p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
