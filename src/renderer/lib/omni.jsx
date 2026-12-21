import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { api } from './api';
import { useNovus } from './store';
import { useRoute } from './router';
import { useT } from './i18n';

/** `github.com/x` and `https://…` are addresses; anything else is a query. */
export function looksLikeUrl(text) {
  const value = String(text ?? '').trim();
  if (/^https?:\/\//i.test(value)) return true;
  return !/\s/.test(value) && /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(value);
}

/**
 * The submit half of the omni behaviour, without any input state, so surfaces
 * that own their own text (the command palette) can reuse exactly the same rules.
 */
export function useOmniSubmit() {
  const t = useT();
  const { selectedEngines, refreshData, settings } = useNovus();
  const { navigate } = useRoute();
  const [pending, setPending] = useState(false);

  const submit = useCallback(async (raw, { target, engineIds, browserId, browserIds, freshness, deep } = {}) => {
    const query = String(raw ?? '').trim();
    if (!query) {
      toast.warning(t('omni.typeFirst'));
      return null;
    }
    const wantEmbedded = target ? target === 'embedded' : Boolean(settings.clickOpensEmbedded);
    const ids = engineIds ?? selectedEngines;
    setPending(true);
    try {
      if (looksLikeUrl(query) && !query.includes(' ')) {
        const url = /^https?:\/\//i.test(query) ? query : `https://${query}`;
        if (wantEmbedded) {
          await api.tabs.create(url);
          navigate('browser');
          toast.success(t('omni.openedInTab'));
        } else {
          const res = await api.sys.openUrl(url, { browserId: browserId && browserId !== 'default' ? browserId : undefined });
          if (res?.error) toast.error(t('omni.openFailed', { error: res.error }));
          else toast.success(t('omni.urlOpened', { url }));
          await refreshData();
        }
        return { url };
      }

      if (!ids.length) {
        toast.error(t('omni.noEngines'));
        navigate('search');
        return null;
      }

      const res = await api.search.run({
        query,
        engineIds: ids,
        browserIds: browserIds ?? (!wantEmbedded && browserId && browserId !== 'default' ? [browserId] : undefined),
        target: wantEmbedded ? 'embedded' : 'external',
        freshness: freshness ?? 'any',
        deep: Boolean(deep),
      });
      if (res?.error) {
        toast.error(res.error);
        return null;
      }
      if (res?.embedded) {
        navigate('browser');
        toast.success(t('omni.tabsOpened', { count: res.count ?? 1 }));
      } else {
        const names = (res?.browsers ?? []).map((b) => b.name).join(' + ') || t('omni.defaultBrowserWord');
        toast.success(t('omni.resultPages', { count: res?.urls?.length ?? ids.length, names }));
        await refreshData();
      }
      return res;
    } catch (err) {
      toast.error(t('omni.searchFailed', { error: err.message }));
      return null;
    } finally {
      setPending(false);
    }
  }, [selectedEngines, settings, navigate, refreshData, t]);

  return { submit, pending };
}

/**
 * One behaviour for every search box in the app (top bar + search lab):
 * address → open it, `!bang` / plain text → fan out across the chosen engines,
 * and honour the "inside Novus" switch by creating native tabs instead.
 */
export function useOmni(initial = '') {
  const [value, setValue] = useState(initial);
  const { submit: run, pending } = useOmniSubmit();
  const submit = useCallback((options = {}) => run(options.text ?? value, options), [run, value]);

  return { value, setValue, submit, pending };
}
