import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useNovus } from '../../lib/store';
import { useRoute } from '../../lib/router';
import { api } from '../../lib/api';
import { Button } from '../ui/button';
import { Dialog, DialogBody, DialogContent } from '../ui/dialog';
import { Field, Input, Textarea } from '../ui/input';
import { Select, useOpenModes } from '../ui/select';
import { useT } from '../../lib/i18n';
import { Badge } from '../ui/badge';
import { BrowserLogo, Icon, SiteLogo } from '../icons';

const EMPTY = { title: '', url: 'https://', group: '', browserId: 'default', mode: 'normal', note: '' };

/** Create / edit a saved link. Also reused by the palette and the empty state. */
export function LinkEditor({ open, onOpenChange, link }) {
  const t = useT();
  const openModes = useOpenModes();
  const { browsers, addLink, updateLink } = useNovus();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(link
      ? {
        title: link.title ?? '',
        url: link.url ?? '',
        group: link.group ?? '',
        browserId: link.browserId ?? 'default',
        mode: link.mode ?? 'normal',
        note: link.note ?? '',
      }
      : EMPTY);
  }, [open, link]);

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const save = async () => {
    const title = form.title.trim();
    const url = form.url.trim();
    if (!title || !url || url === 'https://') {
      toast.error(t('hub.titleRequired'));
      return;
    }
    setSaving(true);
    const payload = {
      title,
      url,
      group: form.group.trim(),
      browserId: form.browserId === 'default' ? null : form.browserId,
      mode: form.mode,
      note: form.note.trim(),
      favorite: link?.favorite ?? false,
      tags: link?.tags ?? [],
    };
    const res = link ? await updateLink(link.id, payload) : await addLink(payload);
    setSaving(false);
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={link ? t('hub.editTitle') : t('hub.newTitle')}
        description={t('hub.editorDesc')}
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
            <Button variant="brand" onClick={save} disabled={saving}>
              <Icon name={saving ? 'loader' : 'save'} size={15} className={saving ? 'animate-spin' : ''} />
              {link ? t('common.save') : t('hub.add')}
            </Button>
          </>
        }
      >
        <DialogBody className="grid gap-3.5">
          <div className="flex items-center gap-3 rounded-lg bg-muted/40 p-3 ring-1 ring-border/60">
            <SiteLogo url={form.url} title={form.title || t('hub.previewFallback')} size={30} />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[13.5px] font-medium">{form.title || t('hub.fieldTitle')}</div>
              <div className="truncate text-[11.5px] text-muted-foreground">{form.url}</div>
            </div>
            <span className="ml-auto text-[11px] text-muted-foreground">{t('hub.livePreview')}</span>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label={t('hub.fieldTitle')}>
              <Input value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="GitHub" autoFocus />
            </Field>
            <Field label={t('hub.fieldGroup')}>
              <Input value={form.group} onChange={(e) => set({ group: e.target.value })} placeholder={t('hub.groupPlaceholder')} />
            </Field>
          </div>

          <Field label={t('hub.fieldUrl')} hint={t('hub.fieldUrlHint')}>
            <Input value={form.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://…" />
          </Field>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label={t('hub.fieldBrowser')} hint={t('hub.fieldBrowserHint')}>
              <Select
                value={form.browserId}
                onChange={(browserId) => set({ browserId })}
                placeholder={t('hub.browserFallback')}
                options={[
                  { value: 'default', label: t('topbar.defaultBrowser') },
                  ...browsers.map((b) => ({ value: b.id, label: b.name, dot: b.color, hint: b.isDefault ? t('hub.systemWord') : '' })),
                ]}
              />
            </Field>
            <Field label={t('hub.fieldMode')}>
              <Select value={form.mode} onChange={(mode) => set({ mode })} options={openModes} />
            </Field>
          </div>

          <Field label={t('hub.fieldNote')}>
            <Textarea value={form.note} onChange={(e) => set({ note: e.target.value })} rows={2} placeholder={t('hub.optionalWord')} />
          </Field>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

/** "Bu bağlantıyı şu tarayıcıda aç" — one-off opening, optional permanent binding. */
export function OpenInChooser({ open, onOpenChange, link }) {
  const t = useT();
  const { browsers, openLink, openLinkIn, updateLink } = useNovus();
  const { navigate } = useRoute();
  if (!link) return null;

  const pick = async (browserId) => {
    await openLinkIn(link.id, browserId);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('hub.openInTitle')} description={`${link.title} · ${link.url}`} width="max-w-md">
        <DialogBody className="grid gap-2">
          {browsers.map((browser) => (
            <Button
              key={browser.id}
              variant="surface"
              className="justify-start gap-3"
              onClick={() => pick(browser.id)}
            >
              <BrowserLogo browser={browser} size={18} />
              <span>{browser.name}</span>
              {browser.isDefault ? <Badge variant="success">{t('hub.systemDefaultBadge')}</Badge> : null}
              <span className="ml-auto text-[11.5px] text-muted-foreground">{t('hub.once')}</span>
            </Button>
          ))}
          {!browsers.length ? <p className="text-[13px] text-muted-foreground">{t('hub.noBrowsers')}</p> : null}

          <Button
            variant="soft"
            className="justify-start gap-3"
            onClick={async () => {
              await openLink(link, { target: 'embedded' });
              onOpenChange(false);
              navigate('browser');
            }}
          >
            <Icon name="window" size={17} />
            {t('hub.openInTab')}
          </Button>

          {browsers.length > 1 ? (
            <Button
              variant="ghost"
              className="justify-start gap-3"
              onClick={async () => {
                for (const browser of browsers) await api.links.openIn(link.id, browser.id);
                toast.success(t('hub.sentToAll', { count: browsers.length }));
                onOpenChange(false);
              }}
            >
              <Icon name="files" size={17} />
              {t('hub.openAll', { count: browsers.length })}
            </Button>
          ) : null}

          {link.browserId ? (
            <Button
              variant="ghost"
              className="justify-start gap-3"
              onClick={async () => {
                await updateLink(link.id, { browserId: null });
                toast.info(t('hub.unbound'));
                onOpenChange(false);
              }}
            >
              <Icon name="undo" size={17} />
              {t('hub.removeBind')}
            </Button>
          ) : (
            <Button
              variant="ghost"
              className="justify-start gap-3"
              onClick={async () => {
                await updateLink(link.id, { browserId: (browsers.find((b) => b.isDefault) ?? browsers[0])?.id ?? null });
                toast.info(t('hub.bound'));
                onOpenChange(false);
              }}
            >
              <Icon name="pin" size={17} />
              {t('hub.pinBrowser')}
            </Button>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
