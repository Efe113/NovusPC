import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { staggerDelay } from '../../lib/design';
import { useT } from '../../lib/i18n';
import { useNovus } from '../../lib/store';
import { fmtAgo } from '../../lib/format';
import { cn } from '../../lib/cn';
import { openModeLabel } from '../ui/select';
import { BrowserLogo, Icon, SiteLogo } from '../icons';
import { Badge } from '../ui/badge';

/**
 * One saved link. The tile shows the *real* brand mark (simple-icons / drawn
 * browser logos), not a letter monogram, and the whole card is a drop target so
 * ordering works without a separate edit mode.
 */
export default function LinkCard({ link, browsers, onOpen, onEdit, onDelete, onToggleFavorite, onDropBefore, index }) {
  const t = useT();
  const { settings } = useNovus();
  /* HTML5 drag-and-drop is attached to the DOM node on purpose: framer-motion
     owns the `onDragStart`/`onDragEnd` props of its components and would swallow
     these native events. */
  const ref = useLinkDnd(link, onDropBefore);
  const bound = link.browserId ? browsers.find((b) => b.id === link.browserId) : null;

  return (
    <motion.article
      ref={ref}
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ type: 'spring', stiffness: 380, damping: 32, mass: 0.6, delay: staggerDelay(settings.design, index) }}
      whileHover={{ y: -3 }}
      draggable
      data-tile
      data-link-id={link.id}
      className={cn(
        'group relative flex cursor-pointer flex-col gap-3 rounded-xl bg-card/70 p-3.5 ring-1 ring-border/70',
        'transition-[box-shadow,background] hover:bg-card hover:ring-primary/40',
        'shadow-[0_14px_30px_-24px_rgb(0_0_0/0.9)]',
      )}
      onClick={() => onOpen(link)}
    >
      <div className="flex items-start gap-3">
        <SiteLogo url={link.url} title={link.title} size={34} className="rounded-[10px]" />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[14px] font-semibold" title={link.url}>
            {link.title}
          </div>
          <div className="truncate text-[11.5px] text-muted-foreground">{link.group || t('hub.defaultGroup')}</div>
        </div>
        <button
          type="button"
          aria-label={t('hub.favorite')}
          onClick={(event) => {
            event.stopPropagation();
            onToggleFavorite(link.id);
          }}
          className={cn(
            'grid size-7 place-items-center rounded-md transition-colors',
            link.favorite ? 'text-warning' : 'text-muted-foreground/50 hover:text-foreground',
          )}
        >
          <Icon name="star" size={15} className={link.favorite ? 'fill-current' : ''} />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {bound ? (
          <Badge variant="brand" className="gap-1.5">
            <BrowserLogo browser={bound} size={13} />
            {bound.name}
          </Badge>
        ) : (
          <Badge variant="outline">{t('hub.autoBadge')}</Badge>
        )}
        {link.mode && link.mode !== 'normal' ? <Badge variant="outline">{openModeLabel(link.mode)}</Badge> : null}
        {link.openCount ? (
          <Badge variant="outline" title={t('hub.openTimes', { count: link.openCount })}>
            <Icon name="history" size={11} />
            {link.openCount}×
          </Badge>
        ) : null}
        <span className="ml-auto text-[11px] text-muted-foreground/80">{fmtAgo(link.lastOpenedAt)}</span>
      </div>

      <div
        className="absolute right-2.5 top-11 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
        onClick={(event) => event.stopPropagation()}
      >
        {[
          { icon: 'external', label: t('hub.openInTitle'), act: () => onEdit(link, 'choose') },
          { icon: 'pencil', label: t('hub.edit'), act: () => onEdit(link) },
          { icon: 'copy', label: t('hub.copyUrl'), act: () => { navigator.clipboard.writeText(link.url); toast.success(t('hub.urlCopied')); } },
          { icon: 'trash', label: t('hub.delete'), act: () => onDelete(link) },
        ].map((action) => (
          <button
            key={action.icon}
            type="button"
            title={action.label}
            aria-label={action.label}
            onClick={action.act}
            className="grid size-6 place-items-center rounded-md bg-card/90 text-muted-foreground ring-1 ring-border/70 transition-colors hover:bg-accent hover:text-foreground"
          >
            <Icon name={action.icon} size={12.5} />
          </button>
        ))}
      </div>
    </motion.article>
  );
}

/** Reorder helper shared with the hub page: move `fromId` in front of `toId`. */
export async function reorderLinks(links, fromId, toId, refresh) {
  const ids = links.map((link) => link.id);
  const from = ids.indexOf(fromId);
  const target = ids.indexOf(toId);
  if (from === -1 || target === -1) return;
  ids.splice(from, 1);
  ids.splice(target, 0, fromId);
  await api.links.reorder(ids);
  await refresh();
}

/** Native drag-and-drop wiring, identical for the card and the row variant. */
function useLinkDnd(link, onDropBefore) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const onStart = (event) => event.dataTransfer?.setData('text/novus-link', link.id);
    const onOver = (event) => event.preventDefault();
    const onDrop = (event) => {
      event.preventDefault();
      const from = event.dataTransfer?.getData('text/novus-link');
      if (from && from !== link.id) onDropBefore(from, link.id);
    };
    node.addEventListener('dragstart', onStart);
    node.addEventListener('dragover', onOver);
    node.addEventListener('drop', onDrop);
    return () => {
      node.removeEventListener('dragstart', onStart);
      node.removeEventListener('dragover', onOver);
      node.removeEventListener('drop', onDrop);
    };
  }, [link.id, onDropBefore]);
  return ref;
}

/**
 * Dense one-line variant of the same link. Reading a list of twenty bookmarks is
 * a different job from scanning a wall of tiles, so the hub offers both.
 */
export function LinkRow({ link, browsers, onOpen, onEdit, onDelete, onToggleFavorite, onDropBefore, index }) {
  const t = useT();
  const { settings } = useNovus();
  const ref = useLinkDnd(link, onDropBefore);
  const bound = link.browserId ? browsers.find((b) => b.id === link.browserId) : null;

  return (
    <motion.div
      ref={ref}
      layout
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 34, delay: staggerDelay(settings.design, index, 10, 100) }}
      draggable
      data-link-id={link.id}
      onClick={() => onOpen(link)}
      className={cn(
        'group relative flex cursor-pointer items-center gap-3 rounded-lg bg-card/55 py-2 pl-2.5 pr-2 ring-1 ring-border/60',
        'transition-colors hover:bg-card hover:ring-primary/40',
      )}
    >
      <span className="cursor-grab text-muted-foreground/40 opacity-0 transition-opacity group-hover:opacity-100">
        <Icon name="grip" size={13} />
      </span>
      <SiteLogo url={link.url} title={link.title} size={24} className="rounded-md" />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[13.5px] font-medium">{link.title}</span>
        <span className="block truncate text-[11.5px] text-muted-foreground" title={link.url}>{link.url}</span>
      </span>
      <Badge variant={bound ? 'brand' : 'outline'} className="hidden shrink-0 gap-1.5 sm:flex">
        {bound ? <BrowserLogo browser={bound} size={12} /> : null}
        {bound ? bound.name : link.group || t('hub.defaultGroup')}
      </Badge>
      <span className="hidden w-[54px] shrink-0 text-right text-[11px] text-muted-foreground/80 md:block" title={t('hub.openTimes', { count: link.openCount ?? 0 })}>
        {link.openCount ? `${link.openCount}×` : '–'}
      </span>
      <span className="hidden w-[64px] shrink-0 text-right text-[11px] text-muted-foreground/70 lg:block">{fmtAgo(link.lastOpenedAt)}</span>
      <span className="flex shrink-0 items-center gap-0.5" onClick={(event) => event.stopPropagation()}>
        {[
          { icon: 'star', label: link.favorite ? t('hub.unfavorite') : t('hub.favoriteAdd'), act: () => onToggleFavorite(link.id), on: link.favorite },
          { icon: 'external', label: t('hub.openInTitle'), act: () => onEdit(link, 'choose') },
          { icon: 'pencil', label: t('hub.edit'), act: () => onEdit(link) },
          { icon: 'trash', label: t('hub.delete'), act: () => onDelete(link) },
        ].map((action) => (
          <button
            key={action.icon}
            type="button"
            title={action.label}
            aria-label={action.label}
            onClick={action.act}
            className={cn(
              'grid size-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
              action.on && 'text-warning hover:text-warning',
              action.icon === 'star' && 'opacity-100',
              action.icon !== 'star' && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
            )}
          >
            <Icon name={action.icon} size={13} className={action.on && action.icon === 'star' ? 'fill-current' : ''} />
          </button>
        ))}
      </span>
    </motion.div>
  );
}
