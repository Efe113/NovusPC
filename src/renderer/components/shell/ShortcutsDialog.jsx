import { useT } from '../../lib/i18n';
import { shortcutGroups } from '../../lib/shortcuts';
import { Dialog, DialogBody, DialogContent } from '../ui/dialog';
import { Kbd } from '../ui/misc';
import { Icon } from '../icons';

/**
 * Klavye kısayolları penceresi (1.3.0). Renders the same `lib/shortcuts` groups as the Settings
 * card, so the keys taught here are the keys the shell binds. The native F1 menu accelerator opens
 * it even while an embedded tab has focus; the AppShell key handler covers the shell itself and
 * the command palette adds an entry for people who look for it by name.
 */
export default function ShortcutsDialog({ open, onOpenChange }) {
  const t = useT();
  const groups = shortcutGroups(t);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('shortcuts.title')}
        description={t('shortcuts.desc')}
        width="max-w-3xl"
        data-shortcuts-dialog
      >
        <DialogBody className="grid gap-3 md:grid-cols-3">
          {groups.map((group) => (
            <div key={group.id} className="grid content-start gap-1.5 rounded-xl bg-muted/25 p-3 ring-1 ring-border/50" data-shortcuts-group={group.id}>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                <Icon name={group.icon} size={12} />
                {group.name}
              </div>
              {group.items.map((item) => (
                <div key={item.keys} className="flex items-baseline gap-2 text-[12.5px]" data-shortcut-dialog={item.keys}>
                  <Kbd className="shrink-0">{item.keys}</Kbd>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground" title={item.label}>{item.label}</span>
                </div>
              ))}
            </div>
          ))}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
