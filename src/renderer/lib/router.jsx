import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { PAGE_IDS } from './nav';

/**
 * Hash routing on purpose: the screenshot harness (--shot/--page) and the
 * browser-refresh path both need a URL that survives a reload without a server,
 * and `app://` serves a single index.html.
 */

const RouteCtx = createContext({ page: 'hub', navigate: () => {}, query: '' });

function readHash() {
  const raw = String(window.location.hash ?? '');
  const [path, search = ''] = raw.replace(/^#\/?/, '').split('?');
  return { page: PAGE_IDS.includes(path) ? path : 'hub', query: search };
}

export function RouterProvider({ children }) {
  const [route, setRoute] = useState(readHash);

  useEffect(() => {
    const sync = () => setRoute(readHash());
    window.addEventListener('hashchange', sync);
    if (!window.location.hash) window.location.hash = '#/hub';
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const navigate = useCallback((page, query = '') => {
    const next = `#/${page}${query ? `?${query}` : ''}`;
    // Same-hash clicks never fire hashchange, so settle the state by hand.
    if (window.location.hash === next) setRoute({ page, query });
    else window.location.hash = next;
  }, []);

  const value = useMemo(() => ({ ...route, navigate }), [route, navigate]);
  return <RouteCtx.Provider value={value}>{children}</RouteCtx.Provider>;
}

export function useRoute() {
  return useContext(RouteCtx);
}
