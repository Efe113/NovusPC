import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useNovus } from '../lib/store';
import { useT, tNow } from '../lib/i18n';
import { useOmni } from '../lib/omni';
import { cn } from '../lib/cn';
import { fmtAgo, localeTag } from '../lib/format';
import { Button } from '../components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import { Input } from '../components/ui/input';
import { Checkbox } from '../components/ui/controls';
import { EngineLogo, Icon, SiteLogo } from '../components/icons';
import AdultControl, { AdultNotice, AdultTag } from '../components/shell/AdultControl';
import { SectionTitle, StatusDot } from '../components/ui/misc';

/* Labels are built inside the component; only the stable keys live here. */
const PRESET_KEYS = ['fast', 'dev', 'enabled', 'all'];

/** Freshness windows (must mirror src/main/engines.js FRESHNESS). */
const FRESH_KEYS = ['any', 'day', 'week', 'month', 'year'];

const OP_KEYS = ['site', 'filetype', 'intitle', 'inurl', 'phrase', 'exclude', 'or'];
/* engines.js tags its plan steps with these words; the map is the contract between
   the two processes, the label next to it is copy. */
const ROLE_KEYS = { 'tam ifade': 'phrase', akademik: 'academic', birincil: 'primary' };

function opText(op) {
  if (op.type === 'phrase') return `"${op.value}"`;
  if (op.type === 'or') return 'OR';
  if (op.type === 'exclude') return `-${op.value}`;
  return `${op.exclude ? '-' : ''}${op.type}:${op.value}`;
}

/** Local search over saved links: every query token must hit one of the fields. */
function matchLinks(links, query) {
  const needle = String(query ?? '').trim().toLocaleLowerCase(localeTag());
  if (needle.length < 2) return [];
  const tokens = needle.split(/\s+/).filter((token) => token.length >= 2 && !token.includes(':'));
  if (!tokens.length) return [];
  return links
    .map((link) => {
      const haystack = `${link.title} ${link.url} ${link.group ?? ''} ${(link.tags ?? []).join(' ')}`.toLocaleLowerCase(localeTag());
      let score = 0;
      for (const token of tokens) {
        if (!haystack.includes(token)) return null;
        score += link.title.toLocaleLowerCase(localeTag()).includes(token) ? 3 : 1;
      }
      return { link, score };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

/**
 * Search lab (0.5.0): one query, many engines — now with operator feedback,
 * freshness windows, a deep-search mode (exact phrase + academic pass), local
 * saved-link matches and a re-openable deep-search archive.
 */
export default function SearchPage() {
  const t = useT();
  const { engines, browsers, links, data, selectedEngines, toggleEngine, selectEngines, applyPreset, settings } = useNovus();
  const omni = useOmni('');
  const [query, setQuery] = useState('');
  const [browserIds, setBrowserIds] = useState([]);
  const [embedded, setEmbedded] = useState(Boolean(settings.clickOpensEmbedded));
  const [freshness, setFreshness] = useState('any');
  const [deep, setDeep] = useState(false);
  const [preview, setPreview] = useState({ rows: [], parsed: null });

  const categories = useMemo(() => {
    const map = new Map();
    for (const engine of engines) {
      /* Engine categories are catalog data (src/main/engines.js); only the fallback group is ours. */
      const key = engine.category || t('srch.catOther');
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(engine);
    }
    return [...map.entries()];
  }, [engines, t]);

  const searchLog = data?.searchLog ?? [];
  const parsed = preview.parsed;
  const operators = parsed?.operators ?? [];
  const localHits = useMemo(() => matchLinks(links, parsed?.raw ?? query), [links, parsed, query]);
  const rows = preview.rows ?? [];

  const presets = useMemo(() => PRESET_KEYS.map((key) => ({ key, label: t(`srch.preset.${key}`), hint: t(`srch.presetHint.${key}`) })), [t]);
  const fresh = useMemo(() => FRESH_KEYS.map((key) => ({ key, label: t(`srch.fresh.${key}`) })), [t]);
  /* The inserted token is a real search operator, so only the sample word follows the language. */
  const help = useMemo(() => {
    const word = t('srch.sampleWord');
    return [
      { key: 'site', token: 'site:github.com ' },
      { key: 'filetype', token: 'filetype:pdf ' },
      { key: 'intitle', token: `intitle:${word} ` },
      { key: 'inurl', token: `inurl:${word} ` },
      { key: 'phrase', token: '"" ' },
      { key: 'exclude', token: `-${word} ` },
      { key: 'or', token: 'OR ' },
    ];
  }, [t]);
  const opLabel = (type) => (OP_KEYS.includes(type) ? t(`srch.op.${type}`) : type);
  const roleText = (role) => (ROLE_KEYS[role] ? t(`srch.role.${ROLE_KEYS[role]}`) : role);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(async () => {
      const res = await api.search.preview(query.trim() || tNow('srch.sampleQuery'), selectedEngines, { freshness, deep }).catch(() => null);
      if (!alive) return;
      if (Array.isArray(res)) setPreview({ rows: res, parsed: null });
      else if (res) setPreview({ rows: res.rows ?? [], parsed: res.parsed ?? null });
    }, 140);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, selectedEngines, freshness, deep]);

  const run = () => omni.submit({
    text: query,
    target: embedded ? 'embedded' : 'external',
    engineIds: selectedEngines,
    browserIds: browserIds.length ? browserIds : undefined,
    freshness,
    deep,
  });

  const insertToken = (token, isPhrase) => {
    setQuery((prev) => {
      const base = prev.trimEnd();
      if (!isPhrase) return `${base}${base ? ' ' : ''}${token}`;
      return `${base}${base ? ' ' : ''}""`;
    });
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
      <div className="grid gap-4">
        <Card>
          <CardHeader>
            <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
              <Icon name="search" size={15} />
            </span>
            <div>
              <CardTitle>{t('srch.queryTitle')}</CardTitle>
              <CardDescription>{t('srch.queryDesc')}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="flex items-center gap-2">
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') run(); }}
                placeholder={t('srch.queryPlaceholder')}
                className="h-10 flex-1 text-[14px]"
                data-lab-query
              />
              <Button variant="brand" size="lg" onClick={run} disabled={omni.pending}>
                <Icon name={omni.pending ? 'loader' : 'arrow-up-right'} size={16} className={omni.pending ? 'animate-spin' : ''} />
                {t('srch.run')}
              </Button>
            </div>

            {/* Operator feedback: what the query means right now. */}
            {operators.length ? (
              <div className="flex flex-wrap items-center gap-1.5" data-search-ops>
                <span className="text-[11px] text-muted-foreground">{t('srch.detected')}</span>
                {operators.map((op, index) => (
                  <span
                    key={`${op.type}-${index}`}
                    data-search-op={op.type}
                    title={opLabel(op.type)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ring-1',
                      op.exclude ? 'bg-destructive/10 text-destructive ring-destructive/30' : 'bg-primary/10 text-primary ring-primary/30',
                    )}
                  >
                    {opText(op)}
                    <span className="text-muted-foreground">· {opLabel(op.type)}</span>
                  </span>
                ))}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">{t('srch.add')}</span>
              {help.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => insertToken(item.token, item.key === 'phrase')}
                  className="rounded-md bg-muted/40 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground ring-1 ring-border/60 transition-colors hover:bg-accent/60 hover:text-foreground"
                >
                  {t(`srch.help.${item.key}`)}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">{t('srch.time')}</span>
              {fresh.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  data-search-fresh={item.key}
                  aria-pressed={freshness === item.key}
                  onClick={() => setFreshness(item.key)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[12px] transition-colors',
                    freshness === item.key
                      ? 'border-primary/50 bg-primary/15 text-foreground'
                      : 'border-border/60 text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item.label}
                </button>
              ))}
              <label className="ml-auto flex cursor-pointer items-center gap-2 rounded-full border border-border/60 px-2.5 py-1 text-[12px]">
                <Checkbox data-search-deep checked={deep} onCheckedChange={(next) => setDeep(next === true)} />
                <Icon name="telescope" size={13} className={deep ? 'text-primary' : 'text-muted-foreground'} />
                {t('srch.deep')}
              </label>
            </div>
            {deep ? (
              <p className="rounded-lg bg-primary/8 px-3 py-2 text-[11.5px] leading-5 text-muted-foreground ring-1 ring-primary/25">
                {t('srch.deepA')} <b>{t('srch.op.phrase')}</b> {t('srch.deepB')} <b>Google Scholar + arXiv</b> {t('srch.deepC')}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5">
              {presets.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  title={preset.hint}
                  onClick={() => {
                    applyPreset(preset.key);
                    toast.info(t('srch.presetToast', { name: preset.label }));
                  }}
                  className="rounded-full border border-border/60 px-2.5 py-1 text-[12px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
                >
                  {preset.label}
                </button>
              ))}
              <span className="ml-auto text-[11.5px] text-muted-foreground">{t('srch.enginesSelected', { count: selectedEngines.length })}</span>
            </div>

            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/40 p-3 ring-1 ring-border/60">
              <label className="flex cursor-pointer items-center gap-2 text-[12.5px]">
                <Checkbox checked={embedded} onCheckedChange={(next) => setEmbedded(Boolean(next))} />
                {t('srch.openInNovus')}
              </label>
              <span className="text-[11.5px] text-muted-foreground">
                {embedded ? t('srch.asLocalTabs') : t('srch.inRealBrowser')}
              </span>
              <span className="ml-auto flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                <StatusDot tone={browserIds.length > 1 ? 'info' : 'muted'} />
                {browserIds.length ? t('srch.browsersCount', { count: browserIds.length }) : t('srch.defaultBrowser')}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t('srch.enginesTitle')}</CardTitle>
              <CardDescription>{t('srch.enginesDesc', { count: engines.length })}</CardDescription>
            </div>
            <CardAction className="flex items-center gap-1.5">
              <AdultControl />
              <Button size="sm" variant="ghost" onClick={() => selectEngines(engines.filter((e) => e.enabled).map((e) => e.id))}>
                <Icon name="list-checks" size={14} />
                {t('srch.enabledOnly')}
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-3">
            <AdultNotice />
            {categories.map(([category, list]) => (
              <div key={category}>
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/70">{category}</div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {list.map((engine) => {
                    const on = selectedEngines.includes(engine.id);
                    return (
                      <button
                        key={engine.id}
                        type="button"
                        onClick={() => toggleEngine(engine.id)}
                        className={cn(
                          'flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left text-[13px] transition-colors',
                          on ? 'border-primary/45 bg-primary/10' : 'border-border/60 hover:border-border hover:bg-accent/40',
                        )}
                      >
                        <span className={cn('grid size-4 place-items-center rounded border', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border/80')}>
                          {on ? <Icon name="check" size={11} /> : null}
                        </span>
                        <EngineLogo engine={engine} size={17} />
                        <span className="truncate">{engine.name}</span>
                        {engine.adult === true ? <AdultTag className="ml-1.5" /> : null}
                        {engine.shortcut ? <span className="ml-auto text-[11px] text-muted-foreground">!{engine.shortcut}</span> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 content-start">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t('srch.browserTitle')}</CardTitle>
              <CardDescription>{t('srch.browserDesc')}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            {browsers.map((browser) => {
              const on = browserIds.includes(browser.id);
              return (
                <button
                  key={browser.id}
                  type="button"
                  onClick={() => setBrowserIds((prev) => (on ? prev.filter((id) => id !== browser.id) : [...prev, browser.id]))}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left text-[13px] transition-colors',
                    on ? 'border-primary/45 bg-primary/10' : 'border-border/60 hover:border-border hover:bg-accent/40',
                  )}
                >
                  <span className={cn('grid size-4 place-items-center rounded border', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border/80')}>
                    {on ? <Icon name="check" size={11} /> : null}
                  </span>
                  <span className="size-2 rounded-full" style={{ background: browser.color }} />
                  {browser.name}
                  {browser.isDefault ? <Badge variant="success" className="ml-auto">{t('srch.defaultBadge')}</Badge> : null}
                  {browser.legacy ? <Badge variant="warning" className="ml-auto">{t('srch.legacyBadge')}</Badge> : null}
                </button>
              );
            })}
            {!browsers.length ? <p className="text-[12.5px] text-muted-foreground">{t('srch.noBrowsers')}</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t('srch.previewTitle')}</CardTitle>
              <CardDescription>{t('srch.previewDesc', { count: rows.length })}{deep ? ` · ${t('srch.planDeep')}` : ''}</CardDescription>
            </div>
            {deep ? <CardAction><Badge variant="brand">{t('srch.deepBadge')}</Badge></CardAction> : null}
          </CardHeader>
          <CardContent className="grid gap-1.5">
            {rows.map((row, index) => (
              <motion.div
                key={`${row.id}-${row.url}`}
                data-preview-row
                data-preview-role={row.role}
                initial={{ opacity: 0, x: 6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: Math.min(index * 0.03, 0.2) }}
                className="flex items-center gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 ring-1 ring-border/50"
              >
                <EngineLogo engine={row} size={15} />
                <span className="w-[92px] shrink-0 truncate text-[12.5px]">{row.name}</span>
                {row.role && row.role !== 'birincil' ? (
                  <Badge variant={row.role === 'akademik' ? 'info' : 'warning'} title={row.why}>{roleText(row.role)}</Badge>
                ) : null}
                <code className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground" title={row.url}>{row.url}</code>
              </motion.div>
            ))}
            {!rows.length ? <p className="text-[12.5px] text-muted-foreground">{t('srch.noEngines')}</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
              <Icon name="link" size={15} />
            </span>
            <div>
              <CardTitle>{t('srch.localTitle')}</CardTitle>
              <CardDescription>{t('srch.localDesc')}</CardDescription>
            </div>
            {localHits.length ? <CardAction><Badge variant="muted">{localHits.length}</Badge></CardAction> : null}
          </CardHeader>
          <CardContent className="grid gap-1.5">
            {localHits.length ? localHits.map(({ link, score }) => (
              <button
                key={link.id}
                type="button"
                data-search-local={link.id}
                onClick={() => omni.submit({ text: link.url, target: embedded ? 'embedded' : 'external' })}
                className="flex items-center gap-2.5 rounded-lg bg-muted/30 px-2.5 py-1.5 text-left ring-1 ring-border/50 transition-colors hover:bg-accent/50"
              >
                <SiteLogo url={link.url} title={link.title} size={16} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[12.5px]">{link.title}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{link.url}</span>
                </span>
                {link.group ? <Badge variant="muted">{link.group}</Badge> : null}
                <span className="text-[10.5px] tabular-nums text-muted-foreground/70">×{score}</span>
              </button>
            )) : (
              <p className="text-[12px] text-muted-foreground">
                {query.trim().length >= 2 ? t('srch.localNone') : t('srch.localIdle')}
              </p>
            )}
          </CardContent>
        </Card>

        {searchLog.length ? (
          <Card>
            <CardHeader>
              <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
                <Icon name="history" size={15} />
              </span>
              <div>
                <CardTitle>{t('srch.historyTitle')}</CardTitle>
                <CardDescription>{t('srch.historyDesc', { count: Math.min(searchLog.length, 6) })}</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid gap-1.5">
              {searchLog.slice(0, 6).map((entry, index) => (
                <button
                  key={`${entry.at}-${index}`}
                  type="button"
                  data-search-log
                  onClick={() => {
                    setQuery(entry.query);
                    setFreshness(entry.freshness ?? 'any');
                    setDeep(Boolean(entry.deep));
                    const known = new Set(engines.map((e) => e.id));
                    const ids = (entry.engineIds ?? []).filter((id) => known.has(id));
                    if (ids.length) selectEngines(ids);
                  }}
                  className="flex items-center gap-2 rounded-lg bg-muted/30 px-2.5 py-1.5 text-left text-[12px] ring-1 ring-border/50 transition-colors hover:bg-accent/50"
                >
                  <span className="min-w-0 flex-1 truncate">{entry.query}</span>
                  {entry.deep ? <Badge variant="brand">{t('srch.deepBadge')}</Badge> : null}
                  {entry.freshness && entry.freshness !== 'any' ? <Badge variant="muted">{fresh.find((f) => f.key === entry.freshness)?.label ?? entry.freshness}</Badge> : null}
                  <span className="shrink-0 text-[11px] text-muted-foreground">{fmtAgo(entry.at)}</span>
                </button>
              ))}
            </CardContent>
          </Card>
        ) : null}

        <SectionTitle
          icon="sparkles"
          title={t('srch.tipTitle')}
          hint={t('srch.tipHint')}
        />
      </div>
    </div>
  );
}
