import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { BRAND_LOGOS } from '../components/icons/logos';
import { Icon, NOVUS_ICON_GROUPS, NOVUS_ICON_LIST, StreamMark } from '../components/icons';
import { BrowserLogo, NovusMark } from '../components/icons/brand';
import { Card, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { cn } from '../lib/cn';
import { useLang, useT } from '../lib/i18n';
import { localeTag } from '../lib/format';

const GROUP_ORDER = Object.keys(NOVUS_ICON_GROUPS);

/**
 * The icon pack, shown in the app: 500 curated glyphs grouped by domain, plus
 * the real logo layer (brand tiles + drawn browser marks) that replaces the old
 * letter monograms.
 *
 * The catalog copy switches with the interface language (1.1.0): the Turkish name is written in
 * novus-set.js, the English one comes from the glyph's own component name.
 */
export default function IconsPage() {
  const t = useT();
  const lang = useLang();
  const labelOf = (entry) => (lang === 'en' ? entry.en || entry.label : entry.label);
  const [group, setGroup] = useState('all');
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(localeTag());
    return NOVUS_ICON_LIST.filter((entry) => {
      if (group !== 'all' && entry.group !== group) return false;
      if (!needle) return true;
      return `${entry.key} ${entry.label} ${entry.en} ${entry.keywords}`.toLocaleLowerCase(localeTag()).includes(needle);
    });
  }, [group, query]);

  const copy = (key) => {
    navigator.clipboard.writeText(`<Icon name="${key}" />`);
    toast.success(`<Icon name="${key}" />`);
  };

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              {t('ico.title')}
              <Badge variant="brand">{NOVUS_ICON_LIST.length}</Badge>
            </CardTitle>
            <CardDescription>
              {t('ico.desc')}
            </CardDescription>
          </div>
        </CardHeader>
        <div className="grid gap-3 px-5 pb-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setGroup('all')}
              className={cn(
                'rounded-full border px-2.5 py-1 text-[12px] transition-colors',
                group === 'all' ? 'border-primary/50 bg-primary/15' : 'border-border/60 text-muted-foreground hover:text-foreground',
              )}
            >
              {t('ico.all')} · {NOVUS_ICON_LIST.length}
            </button>
            {GROUP_ORDER.map((key) => {
              const count = NOVUS_ICON_LIST.filter((entry) => entry.group === key).length;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setGroup(key)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[12px] transition-colors',
                    group === key ? 'border-primary/50 bg-primary/15' : 'border-border/60 text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t(`ico.group.${key}`)} · {count}
                </button>
              );
            })}
            <div className="relative ml-auto min-w-[200px]">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
                <Icon name="search" size={14} />
              </span>
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('ico.searchPlaceholder')} className="h-8 pl-9 text-[13px]" />
            </div>
          </div>

          {!visible.length ? (
            <p className="py-8 text-center text-[13px] text-muted-foreground">{t('ico.noMatch')}</p>
          ) : (
            <motion.div layout className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
              {visible.map((entry, index) => {
                const Glyph = entry.icon;
                return (
                  <motion.button
                    key={entry.key}
                    layout
                    initial={{ opacity: 0, scale: 0.94 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: Math.min(index * 0.006, 0.12) }}
                    type="button"
                    onClick={() => copy(entry.key)}
                    title={`${labelOf(entry)} · ${entry.key}`}
                    className="group flex flex-col items-center gap-1.5 rounded-lg border border-border/50 bg-card/50 px-2 py-2.5 transition-colors hover:border-primary/40 hover:bg-accent/50"
                  >
                    <Glyph size={20} className="text-foreground transition-transform group-hover:scale-110" />
                    <span className="w-full truncate text-center text-[11px] text-muted-foreground">{entry.key}</span>
                    <span className="w-full truncate text-center text-[10px] leading-3 text-muted-foreground/70">{labelOf(entry)}</span>
                  </motion.button>
                );
              })}
            </motion.div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>{t('ico.brandsTitle')}</CardTitle>
            <CardDescription>
              {t('ico.brandsDesc')}
            </CardDescription>
          </div>
        </CardHeader>
        <div className="flex flex-wrap gap-3 px-5 pb-5">
          {Object.entries(BRAND_LOGOS).map(([slug, brand]) => (
            <div key={slug} className="flex w-[104px] flex-col items-center gap-1.5">
              <span
                className="grid size-11 place-items-center rounded-[30%] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)]"
                style={{ background: brand.bg }}
                title={brand.title}
              >
                <svg width={26} height={26} viewBox="0 0 24 24">
                  <path d={brand.path} fill={brand.fg} />
                </svg>
              </span>
              <span className="w-full truncate text-center text-[11px] text-muted-foreground">{brand.title}</span>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t('ico.browsersTitle')}</CardTitle>
              <CardDescription>{t('ico.browsersDesc')}</CardDescription>
            </div>
          </CardHeader>
          <div className="flex flex-wrap items-end gap-5 px-5 pb-5">
            {[
              { id: 'chrome', name: 'Chrome' },
              { id: 'edge', name: 'Edge' },
              { id: 'iexplore', name: 'IE' },
              { id: 'firefox', name: 'Firefox' },
              { id: 'operagx', name: 'Opera GX' },
              { id: 'brave', name: 'Brave' },
              { id: 'vivaldi', name: 'Vivaldi' },
            ].map((item) => (
              <div key={item.id} className="flex flex-col items-center gap-1.5">
                <BrowserLogo browser={item} size={40} />
                <span className="text-[11px] text-muted-foreground">{item.name}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Novus & Novus Stream</CardTitle>
              <CardDescription>{t('ico.novusDesc')}</CardDescription>
            </div>
          </CardHeader>
          <div className="flex flex-wrap items-center gap-6 px-5 pb-5">
            <div className="flex flex-col items-center gap-2">
              <NovusMark size={48} />
              <span className="brand-text text-[20px] font-bold tracking-[-0.03em]">Novus</span>
              <Button size="sm" variant="ghost" onClick={() => toast.info(t('ico.assetNote'))}>
                <Icon name="package" size={14} />
                asset: novus-logo.svg
              </Button>
            </div>
            <div className="flex flex-col items-center gap-2">
              <StreamMark size={46} />
              <span className="text-[12px] text-muted-foreground">Novus Stream</span>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
