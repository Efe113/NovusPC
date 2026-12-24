import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { cn } from '../../lib/cn';
import { tNow } from '../../lib/i18n';
import { localeTag } from '../../lib/format';
import { Icon, SiteLogo } from '../icons';
import { Button } from '../ui/button';
import { Kbd } from '../ui/misc';
import { Tooltip } from '../ui/controls';

/**
 * The five tab structures the user can pick in Ayarlar → "Sekme görünümü".
 * Each one is a real trade-off, not just a different colour:
 *   pills     – default, calm, works with a handful of tabs
 *   chrome    – connected to the toolbar, most familiar to browser users
 *   compact   – icon only, gives the page almost the whole window
 *   vertical  – left rail with titles + urls, best when many tabs are open
 *   switcher  – no strip at all, one button opens a searchable switcher
 */
export const TAB_LAYOUTS = [
  { id: 'pills', icon: 'tab' },
  { id: 'chrome', icon: 'window' },
  { id: 'compact', icon: 'sidebar' },
  { id: 'vertical', icon: 'list' },
  { id: 'switcher', icon: 'grip' },
];

/* Every consumer (settings card, palette, toasts) reads the same two words, so the names
   live in the dictionary and are looked up by id rather than carried on the table. */
export const layoutName = (id) => tNow(`tab.layout.${id}`);
export const layoutHint = (id) => tNow(`tab.layoutHint.${id}`);

export const isTabLayout = (value) => TAB_LAYOUTS.some((layout) => layout.id === value);

/** Plain helper (not a component) — every caller uses `TabTitle(tab)` directly. */
function TabTitle(tab) {
  if (!tab) return tNow('tab.untitled');
  /* Sansürlü sekme (1.4.0): main adresi ve başlığı göndermez, satır uyarıyı yazar. */
  if (tab.censored) return tab.censoredBy === 'time' ? tNow('tab.censoredTimeTitle') : tNow('tab.censoredTitle');
  if (tab.crashed) return `${tab.title || tNow('tab.word')} (${tNow('tab.crashed')})`;
  return tab.title || tNow('tab.untitled');
}

/** Adresin göründüğü her yer (ipucu, dikey şerit, geçiş paneli) bu tek kapıdan geçer. */
const tabAddress = (tab) => (tab?.censored ? tNow('tab.censoredAddress') : tab?.url ?? '');

function TabIcon({ tab, size = 15 }) {
  if (tab.loading) return <Icon name="loader" size={size} className="animate-spin text-primary" />;
  return <SiteLogo url={tab.url} title={TabTitle(tab)} size={size} />;
}

/**
 * Drag & drop tab reorder (0.5.0). HTML5 DnD keeps the DOM stable while dragging and
 * commits the move on drop through `onMove(fromId, toId)`; middle-click closes a tab.
 *
 * 0.8.0 adds the tear-off half: `onDrag(id|null)` tells the page that a tab is in flight
 * (it parks the native view so the drop zone can receive events) and the row is marked
 * with `data-tab-drag` while it is the one being moved.
 */
function useTabDrag({ onMove, onDrag }) {
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);
  const begin = (id) => {
    setDragId(id);
    onDrag?.(id);
  };
  const end = () => {
    setDragId(null);
    setOverId(null);
    onDrag?.(null);
  };
  const props = (tab) => {
    if (!onMove && !onDrag) return {};
    const id = tab.id;
    return {
      draggable: true,
      'data-tab-drag': dragId === id ? 'source' : undefined,
      'data-tab-over': overId === id && dragId !== id ? 'true' : undefined,
      onDragStart: (event) => {
        begin(id);
        try {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', String(id));
        } catch { /* synthetic drag without dataTransfer */ }
      },
      onDragEnd: end,
      onDragOver: (event) => {
        if (dragId == null || dragId === id) return;
        event.preventDefault();
        try { event.dataTransfer.dropEffect = 'move'; } catch { /* ignore */ }
        if (overId !== id) setOverId(id);
      },
      onDrop: (event) => {
        event.preventDefault();
        const raw = event.dataTransfer?.getData?.('text/plain');
        const from = dragId ?? (raw ? Number(raw) : NaN);
        end();
        if (Number.isFinite(from) && from !== id) onMove?.(from, id);
      },
    };
  };
  return { dragId, overId, props };
}

/**
 * Tear-off drop zone (0.8.0). It only exists while a tab is in flight, and the page has to
 * park the native view for the same moment — a `WebContentsView` is a child window, so it
 * eats the dragover events that would otherwise land here. Dropping hands the screen
 * coordinates over, which is what puts the new window on the monitor under the cursor.
 */
export function TabDetachZone({ tabId, onDetach }) {
  const [over, setOver] = useState(false);
  if (tabId == null) return null;
  return (
    <div
      data-tab-detach="target"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex justify-center pb-5"
    >
      <div
        onDragOver={(event) => {
          event.preventDefault();
          try { event.dataTransfer.dropEffect = 'move'; } catch { /* ignore */ }
          if (!over) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          onDetach({ x: event.screenX, y: event.screenY });
        }}
        className={cn(
          'pointer-events-auto flex items-center gap-2 rounded-full border border-dashed px-4 py-2 text-[12.5px] shadow-xl backdrop-blur transition-colors',
          over ? 'border-primary bg-primary/20 text-foreground' : 'border-border bg-card/85 text-muted-foreground',
        )}
      >
        <Icon name={over ? 'external' : 'grip'} size={14} />
        {tNow('tab.dropHere')}
      </div>
    </div>
  );
}

/** Marks a tab whose page now lives in its own window (0.8.0). */
function DetachedMark({ compact = false }) {
  if (compact) {
    return (
      <span
        data-tab-detached="1"
        title={tNow('tab.detachedCompact')}
        className="absolute -right-1 -top-1 z-10 grid size-3.5 place-items-center rounded-full bg-primary/25 text-primary ring-1 ring-primary/60"
      >
        <Icon name="external" size={8} />
      </span>
    );
  }
  return (
    <span
      data-tab-detached="1"
      title={tNow('tab.detached')}
      className="grid size-4 shrink-0 place-items-center rounded bg-primary/15 text-primary"
    >
      <Icon name="external" size={10} />
    </span>
  );
}

/** Uyuyan sekme işareti (1.3.0): arka planda boşta kalan sekme belleğini bırakmıştır; tıklanınca yeniden yüklenir. */
function SleepChip({ compact = false }) {
  if (compact) {
    return (
      <span
        data-tab-sleeping-mark="1"
        title={tNow('tab.sleepingTip')}
        className="absolute -bottom-0.5 -left-0.5 z-10 grid size-3.5 place-items-center rounded-full bg-card text-muted-foreground ring-1 ring-border/70"
      >
        <Icon name="moon" size={8} />
      </span>
    );
  }
  return (
    <span
      data-tab-sleeping-mark="1"
      title={tNow('tab.sleepingTip')}
      className="flex shrink-0 items-center gap-1 rounded-full bg-muted/60 px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground ring-1 ring-border/60"
    >
      <Icon name="moon" size={9} />
      {tNow('tab.sleeping')}
    </span>
  );
}

/**
 * Sansürlü sekme işareti (1.4.0): sekme şeritte kalır ama sayfa hiç yüklenmez; satır adres
 * yerine uyarıyı yazar. `by` 'rule' listeden, 'time' günlük sürenin dolmasından gelir.
 */
function CensorChip({ compact = false, by = 'rule' }) {
  const tip = by === 'time' ? tNow('tab.censoredTimeTip') : tNow('tab.censoredTip');
  if (compact) {
    return (
      <span
        data-tab-censored-mark="1"
        title={tip}
        className="absolute -bottom-0.5 -right-0.5 z-10 grid size-3.5 place-items-center rounded-full bg-destructive/20 text-destructive ring-1 ring-destructive/60"
      >
        <Icon name="shield-ban" size={8} />
      </span>
    );
  }
  return (
    <span
      data-tab-censored-mark="1"
      title={tip}
      className="flex shrink-0 items-center gap-1 rounded-full bg-destructive/15 px-1.5 py-0.5 text-[10px] leading-none text-destructive ring-1 ring-destructive/40"
    >
      <Icon name="shield-ban" size={9} />
      {by === 'time' ? tNow('tab.censoredTime') : tNow('tab.censored')}
    </span>
  );
}

/** Gizli sekme işareti (1.4.0): geçmişe, oturuma ve kapanan sekme yığına yazmaz. */
function PrivateChip({ compact = false }) {
  if (compact) {
    return (
      <span
        data-tab-private-mark="1"
        title={tNow('tab.privateTip')}
        className="absolute -right-0.5 -top-0.5 z-10 grid size-3.5 place-items-center rounded-full bg-primary/20 text-primary ring-1 ring-primary/60"
      >
        <Icon name="eye-off" size={8} />
      </span>
    );
  }
  return (
    <span
      data-tab-private-mark="1"
      title={tNow('tab.privateTip')}
      className="flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] leading-none text-primary ring-1 ring-primary/40"
    >
      <Icon name="eye-off" size={9} />
      {tNow('tab.private')}
    </span>
  );
}

/** Not işaret (1.4.0): bu adres için kayıtlı bir not var; metin main'de durur. */
function NoteMark({ compact = false }) {
  if (compact) {
    return (
      <span
        data-tab-note-mark="1"
        title={tNow('tab.noteTip')}
        className="absolute -bottom-0.5 -right-0.5 z-10 grid size-3.5 place-items-center rounded-full bg-card text-muted-foreground ring-1 ring-border/70"
      >
        <Icon name="notebook" size={8} />
      </span>
    );
  }
  return (
    <span
      data-tab-note-mark="1"
      title={tNow('tab.noteTip')}
      className="grid size-4 shrink-0 place-items-center rounded bg-muted/60 text-muted-foreground ring-1 ring-border/60"
    >
      <Icon name="notebook" size={10} />
    </span>
  );
}

/** Middle mouse button closes the tab (browser convention); a pinned tab ignores it (1.2.0). */
function auxClose(onClose, tab) {
  const id = tab.id;
  return {
    onAuxClick: (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      event.stopPropagation();
      if (tab.pinned) return;
      onClose(id);
    },
    onMouseDown: (event) => {
      if (event.button === 1) event.preventDefault();
    },
  };
}

function CloseButton({ onClose, className }) {
  return (
    <button
      type="button"
      data-tab-close="1"
      aria-label={tNow('tab.closeAria')}
      onClick={(event) => {
        event.stopPropagation();
        onClose();
      }}
      className={cn(
        'grid size-4 shrink-0 place-items-center rounded text-muted-foreground transition-colors',
        'hover:bg-destructive/20 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/60',
        className,
      )}
    >
      <Icon name="close" size={11} />
    </button>
  );
}

/** Sabit sekme işareti (1.2.0): tıklamak sabitlemeyi kaldırır; satırda kapat düğmesinin yerini alır. */
function PinMark({ tab, onPin, className }) {
  return (
    <button
      type="button"
      data-tab-pin={tab.id}
      aria-label={tNow('tab.unpin')}
      title={tNow('tab.pinnedTip')}
      onClick={(event) => {
        event.stopPropagation();
        onPin?.(tab.id, false);
      }}
      className={cn(
        'grid size-4 shrink-0 place-items-center rounded text-primary transition-colors hover:bg-primary/20 focus-visible:ring-2 focus-visible:ring-ring/60',
        className,
      )}
    >
      <Icon name="pin" size={11} />
    </button>
  );
}

/** Sekme başına sessize alma (1.2.0): sessizken sürekli görünür, açıkken hover'da belirir. */
function MuteButton({ tab, onMute, className }) {
  const muted = Boolean(tab.muted);
  return (
    <button
      type="button"
      data-tab-mute={tab.id}
      data-muted={muted ? '1' : '0'}
      aria-label={muted ? tNow('tab.unmute') : tNow('tab.mute')}
      title={muted ? tNow('tab.unmute') : tNow('tab.mute')}
      onClick={(event) => {
        event.stopPropagation();
        onMute?.(tab.id, !muted);
      }}
      className={cn(
        'grid size-4 shrink-0 place-items-center rounded transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60',
        muted ? 'text-primary' : 'text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100 group-focus-within:opacity-100',
        className,
      )}
    >
      <Icon name={muted ? 'volume-x' : 'volume'} size={12} />
    </button>
  );
}

/** Sekme satırının işaretleri: veri öznitelikleri testin ve stillerin ortak dili. */
function tabMarks(tab, activeId) {
  return {
    'data-tab-pinned': tab.pinned ? '1' : undefined,
    'data-tab-muted': tab.muted ? '1' : undefined,
    'data-tab-sleeping': tab.sleeping ? '1' : undefined,
    /* 1.4.0: sansürlü, gizli ve notlu sekme şeritten de okunur. */
    'data-tab-censored': tab.censored ? '1' : undefined,
    'data-tab-private': tab.private ? '1' : undefined,
    'data-tab-note': tab.note ? '1' : undefined,
    'data-tab-active': tab.id === activeId ? '1' : undefined,
  };
}

/** Tiny mock of each structure, used as the preview inside Settings. */
export function LayoutPreview({ layout, active = true }) {
  const bar = 'rounded-[3px] bg-muted-foreground/35';
  if (layout === 'vertical') {
    return (
      <div className="flex h-full w-full gap-1">
        <div className="flex w-[34%] flex-col gap-1 rounded bg-muted/50 p-1">
          <div className={cn('h-1.5 w-full', bar, active && 'bg-primary/70')} />
          <div className="h-1.5 w-full rounded-[3px] bg-muted-foreground/20" />
        </div>
        <div className="flex-1 rounded bg-muted/30" />
      </div>
    );
  }
  if (layout === 'switcher') {
    return (
      <div className="flex h-full w-full flex-col gap-1">
        <div className="flex items-center gap-1">
          <div className={cn('h-2.5 w-[52%] rounded', bar, active && 'bg-primary/70')} />
          <div className="h-2.5 flex-1 rounded bg-muted-foreground/15" />
        </div>
        <div className="flex-1 rounded bg-muted/30" />
      </div>
    );
  }
  if (layout === 'compact') {
    return (
      <div className="flex h-full w-full flex-col gap-1">
        <div className="flex items-center gap-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className={cn('size-2.5 rounded-[3px]', i === 0 && active ? 'bg-primary/70' : 'bg-muted-foreground/25')} />
          ))}
        </div>
        <div className="flex-1 rounded bg-muted/30" />
      </div>
    );
  }
  const chrome = layout === 'chrome';
  return (
    <div className="flex h-full w-full flex-col gap-0.5">
      <div className={cn('flex items-end gap-0.5', !chrome && 'gap-1')}>
        {[0, 1].map((i) => (
          <div
            key={i}
            className={cn(
              'h-2.5 w-[38%]',
              chrome ? 'rounded-t-md' : 'rounded',
              i === 0 && active ? (chrome ? 'bg-primary/70' : 'bg-primary/60') : 'bg-muted-foreground/20',
            )}
          />
        ))}
      </div>
      <div className={cn('h-2 w-full rounded', chrome ? 'bg-muted/70' : 'bg-muted/40')} />
      <div className="flex-1 rounded-b bg-muted/30" />
    </div>
  );
}

/**
 * Horizontal structures (pills / chrome / compact). `vertical` and `switcher`
 * render their own containers, because they change the page geometry.
 */
export function TabStrip({ layout, tabs, activeId, onSelect, onClose, onNew, onMove, onContext, onDrag, onMute, onPin }) {
  const active = tabs.find((tab) => tab.id === activeId);
  const drag = useTabDrag({ onMove, onDrag });

  if (layout === 'compact') {
    return (
      <div className="flex items-center gap-1.5">
        <div className="scrollbar-none flex items-center gap-1 overflow-x-auto rounded-lg bg-card/50 p-1 ring-1 ring-border/60">
          {tabs.map((tab) => (
            <Tooltip key={tab.id} content={`${TabTitle(tab)}${tab.sleeping ? ` · ${tNow('tab.sleeping')}` : ''} · ${tabAddress(tab)}`}>
              <button
                type="button"
                data-tab-id={tab.id}
                {...tabMarks(tab, activeId)}
                onClick={() => onSelect(tab.id)}
                onContextMenu={(event) => onContext?.(event, tab)}
                {...drag.props(tab)}
                {...auxClose(onClose, tab)}
                aria-label={TabTitle(tab)}
                className={cn(
                  'relative grid size-7 shrink-0 place-items-center rounded-md transition-colors',
                  tab.id === activeId ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                  drag.dragId === tab.id && 'opacity-45',
                  drag.overId === tab.id && drag.dragId !== tab.id && 'bg-primary/25 ring-2 ring-primary/60',
                )}
              >
                {tab.detached ? <DetachedMark compact /> : null}
                {tab.pinned ? (
                  <span data-tab-pinned-mark title={tNow('tab.pinnedTip')} className="absolute -left-0.5 -top-0.5 z-10 grid size-3.5 place-items-center rounded-full bg-primary/25 text-primary ring-1 ring-primary/60">
                    <Icon name="pin" size={8} />
                  </span>
                ) : null}
                {tab.muted ? (
                  <span data-tab-muted-mark title={tNow('tab.mutedMark')} className="absolute -bottom-0.5 -right-0.5 z-10 grid size-3.5 place-items-center rounded-full bg-card text-primary ring-1 ring-primary/50">
                    <Icon name="volume-x" size={8} />
                  </span>
                ) : null}
                {tab.sleeping ? <SleepChip compact /> : null}
                {/* 1.4.0: sansürlü ve notlu sekme simgenin köşesinden okunur. */}
                {tab.censored ? <CensorChip compact by={tab.censoredBy} /> : null}
                {tab.private ? <PrivateChip compact /> : null}
                {!tab.censored && tab.note ? <NoteMark compact /> : null}
                {tab.id === activeId ? (
                  <motion.span layoutId="tab-active" className="absolute inset-0 rounded-md bg-accent ring-1 ring-border/80" />
                ) : null}
                <span className="relative">
                  <TabIcon tab={tab} size={15} />
                </span>
              </button>
            </Tooltip>
          ))}
          <Button size="icon-sm" variant="ghost" onClick={onNew} aria-label={tNow('tab.new')} data-tab-new>
            <Icon name="plus" size={14} />
          </Button>
        </div>
        <span className="min-w-0 truncate text-[12.5px] text-muted-foreground">
          {active ? TabTitle(active) : tNow('tab.none')}
        </span>
        <Badge count={tabs.length} />
      </div>
    );
  }

  const chrome = layout === 'chrome';
  return (
    <div className={cn('flex items-end gap-2', chrome && 'pb-0')}>
      <div
        className={cn(
          'scrollbar-thin flex flex-1 items-end gap-1.5 overflow-x-auto',
          chrome && 'gap-0.5 rounded-t-lg px-1 pt-1',
        )}
      >
        {tabs.map((tab) => (
          <motion.div
            key={tab.id}
            data-tab-id={tab.id}
            {...tabMarks(tab, activeId)}
            layout
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            {...drag.props(tab)}
            {...auxClose(onClose, tab)}
            onClick={() => onSelect(tab.id)}
            onContextMenu={(event) => onContext?.(event, tab)}
            title={`${TabTitle(tab)}\n${tabAddress(tab)}\n${tNow('tab.dragTips')}`}
            className={cn(
              'group flex shrink-0 cursor-pointer items-center gap-2 text-[12.5px] transition-colors',
              chrome
                ? cn(
                  'rounded-t-lg px-2.5 py-1.5',
                  tab.id === activeId
                    ? 'bg-card text-foreground ring-1 ring-border/70'
                    : 'bg-card/35 text-muted-foreground hover:bg-card/60 hover:text-foreground',
                )
                : cn(
                  'rounded-lg px-2.5 py-1.5',
                  tab.id === activeId
                    ? 'bg-accent text-foreground ring-1 ring-border'
                    : 'bg-card/60 text-muted-foreground ring-1 ring-border/50 hover:text-foreground',
                ),
              drag.dragId === tab.id && 'opacity-45',
              drag.overId === tab.id && drag.dragId !== tab.id && 'ring-2 ring-primary/60',
            )}
          >
            <TabIcon tab={tab} />
            <span className="max-w-[180px] truncate">{TabTitle(tab)}</span>
            {tab.sleeping ? <SleepChip /> : null}
            {/* 1.4.0: sansürlü satır adres taşımaz, uyarı taşır. */}
            {tab.censored ? <CensorChip by={tab.censoredBy} /> : null}
            {tab.private ? <PrivateChip /> : null}
            {!tab.censored && tab.note ? <NoteMark /> : null}
            {tab.detached ? <DetachedMark /> : null}
            <MuteButton tab={tab} onMute={onMute} />
            {tab.pinned
              ? <PinMark tab={tab} onPin={onPin} />
              : <CloseButton onClose={() => onClose(tab.id)} className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" />}
          </motion.div>
        ))}
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={onNew}
          aria-label={tNow('tab.new')}
          data-tab-new
          className={cn('mb-0.5 shrink-0', chrome && 'mb-1')}
        >
          <Icon name="plus" size={14} />
        </Button>
      </div>
    </div>
  );
}

/** Left rail structure: titles plus urls, so 10+ tabs stay readable. */
export function TabRail({ tabs, activeId, onSelect, onClose, onNew, onMove, onContext, onDrag, onMute, onPin }) {
  const drag = useTabDrag({ onMove, onDrag });
  return (
    <div className="flex h-full w-[210px] shrink-0 flex-col overflow-hidden rounded-xl bg-card/45 ring-1 ring-border/70">
      <div className="flex shrink-0 items-center gap-2 border-b border-border/70 px-2.5 py-2">
        <Icon name="list" size={14} className="text-muted-foreground" />
        <span className="text-[12px] font-medium">{tNow('tab.railTitle')}</span>
        <Badge count={tabs.length} />
        <Button size="icon-sm" variant="ghost" onClick={onNew} aria-label={tNow('tab.new')} className="ml-auto" data-tab-new>
          <Icon name="plus" size={14} />
        </Button>
      </div>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-1.5">
        {tabs.map((tab) => (
          <motion.button
            key={tab.id}
            type="button"
            data-tab-id={tab.id}
            {...tabMarks(tab, activeId)}
            layout
            {...drag.props(tab)}
            {...auxClose(onClose, tab)}
            onClick={() => onSelect(tab.id)}
            onContextMenu={(event) => onContext?.(event, tab)}
            title={tNow('tab.dragTips')}
            className={cn(
              'group relative flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px]',
              tab.id === activeId ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground',
              drag.dragId === tab.id && 'opacity-45',
              drag.overId === tab.id && drag.dragId !== tab.id && 'ring-2 ring-primary/60',
            )}
          >
            {tab.id === activeId ? (
              <motion.span layoutId="rail-active" className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-primary" />
            ) : null}
            <span className="mt-0.5 shrink-0">
              <TabIcon tab={tab} size={14} />
            </span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate">{TabTitle(tab)}</span>
              <span className="mt-0.5 block truncate text-[11px] opacity-60">{tabAddress(tab)}</span>
            </span>
            {tab.sleeping ? <SleepChip compact /> : null}
            {tab.censored ? <CensorChip compact by={tab.censoredBy} /> : null}
            {tab.private ? <PrivateChip compact /> : null}
            {!tab.censored && tab.note ? <NoteMark compact /> : null}
            {tab.detached ? <DetachedMark /> : null}
            <MuteButton tab={tab} onMute={onMute} className="mt-0.5" />
            {tab.pinned
              ? <PinMark tab={tab} onPin={onPin} className="mt-0.5" />
              : <CloseButton onClose={() => onClose(tab.id)} className="mt-0.5 opacity-0 group-hover:opacity-100" />}
          </motion.button>
        ))}
        {!tabs.length ? (
          <p className="px-2 py-6 text-center text-[12px] text-muted-foreground">
            {tNow('tab.noneOpen')}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Badge({ count }) {
  return (
    <span className="rounded-full bg-muted/70 px-1.5 py-0.5 text-[10.5px] tabular-nums text-muted-foreground ring-1 ring-border/60">
      {count}
    </span>
  );
}

/**
 * Structure with no strip: one button, and a searchable switcher panel that
 * closes on Escape or a click anywhere outside it.
 */
export function TabSwitcher({ tabs, activeId, onSelect, onClose, onNew, onCycle, onContext, onDrag, onMute, onPin }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const rootRef = useRef(null);
  const active = tabs.find((tab) => tab.id === activeId);
  const drag = useTabDrag({ onMove: null, onDrag });

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const shown = useMemo(() => {
    const needle = filter.trim().toLocaleLowerCase(localeTag());
    if (!needle) return tabs;
    return tabs.filter((tab) => `${TabTitle(tab)} ${tabAddress(tab)}`.toLocaleLowerCase(localeTag()).includes(needle));
  }, [tabs, filter]);

  return (
    <div ref={rootRef} className="relative flex items-center gap-1.5">
      <button
        type="button"
        data-tab-id={active?.id}
        {...(active ? tabMarks(active, activeId) : {})}
        onClick={() => {
          setOpen((v) => !v);
          setFilter('');
        }}
        {...(active ? drag.props(active) : {})}
        title={active ? `${TabTitle(active)}\n${tNow('tab.dragDetach')}` : undefined}
        aria-expanded={open}
        className={cn(
          'flex min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] transition-colors',
          open ? 'bg-accent text-foreground ring-1 ring-border' : 'bg-card/60 text-muted-foreground ring-1 ring-border/50 hover:text-foreground',
        )}
      >
        {active ? <TabIcon tab={active} /> : <Icon name="tab" size={15} />}
        <span className="max-w-[280px] truncate">{active ? TabTitle(active) : tNow('tab.selectPrompt')}</span>
        {active?.censored ? <CensorChip by={active.censoredBy} /> : null}
        {active?.private ? <PrivateChip /> : null}
        {active?.detached ? <DetachedMark /> : null}
        <Badge count={tabs.length} />
        <Icon name="chevron-down" size={13} className={cn('transition-transform', open && 'rotate-180')} />
      </button>
      <Tooltip content={tNow('tab.nextTip')}>
        <Button size="icon-sm" variant="ghost" onClick={() => onCycle(1)} aria-label={tNow('tab.nextAria')}>
          <Icon name="arrow-right" size={14} />
        </Button>
      </Tooltip>

      {open ? (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          className="absolute left-0 top-full z-30 mt-1.5 w-[420px] overflow-hidden rounded-xl bg-popover ring-1 ring-border shadow-[0_30px_70px_-30px_rgb(0_0_0/0.9)]"
        >
          <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
            <Icon name="search" size={14} className="text-muted-foreground" />
            <input
              autoFocus
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={tNow('tab.searchPlaceholder')}
              className="h-7 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/70"
            />
            <Kbd>Esc</Kbd>
          </div>
          <div className="scrollbar-thin max-h-[280px] overflow-y-auto p-1.5">
            {shown.map((tab) => (
              <div
                key={tab.id}
                className={cn(
                  'group flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px]',
                  tab.id === activeId ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/40',
                )}
              >
                <button type="button" data-tab-id={tab.id} {...tabMarks(tab, activeId)} className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => { onSelect(tab.id); setOpen(false); }} onContextMenu={(event) => onContext?.(event, tab)} {...auxClose(onClose, tab)}>
                  <TabIcon tab={tab} size={14} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate">{TabTitle(tab)}</span>
                    <span className="block truncate text-[11px] opacity-60">{tabAddress(tab)}</span>
                  </span>
                </button>
                {tab.sleeping ? <SleepChip /> : null}
                {tab.censored ? <CensorChip by={tab.censoredBy} /> : null}
                {tab.private ? <PrivateChip /> : null}
                {!tab.censored && tab.note ? <NoteMark /> : null}
                {tab.detached ? <DetachedMark /> : null}
                <MuteButton tab={tab} onMute={onMute} />
                {tab.pinned
                  ? <PinMark tab={tab} onPin={onPin} />
                  : <CloseButton onClose={() => onClose(tab.id)} className="opacity-0 group-hover:opacity-100" />}
              </div>
            ))}
            {!shown.length ? <p className="px-2 py-5 text-center text-[12px] text-muted-foreground">{tNow('tab.noMatch')}</p> : null}
          </div>
          <div className="flex items-center gap-2 border-t border-border/70 bg-muted/20 px-3 py-2">
            <Button size="sm" variant="ghost" onClick={() => { onNew(); setOpen(false); }} data-tab-new>
              <Icon name="plus" size={14} />
              {tNow('tab.new')}
            </Button>
            <span className="ml-auto text-[11.5px] text-muted-foreground">
              {tNow('tab.openCount', { count: tabs.length })}
            </span>
          </div>
        </motion.div>
      ) : null}
    </div>
  );
}
