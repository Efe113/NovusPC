import { toast } from 'sonner';
import { api } from './api';
import { tNow } from './i18n';

/** Small shared side-effects, so pages never call the bridge ad hoc. */

export async function openExternal(url) {
  const res = await api.sys.openExternal(url);
  if (res?.ok === false) toast.error(res.error);
  return res;
}

export async function copyText(text, label = tNow('actions.copied')) {
  try {
    await navigator.clipboard.writeText(String(text ?? ''));
    toast.success(label);
  } catch {
    toast.error(tNow('actions.copyFailed'));
  }
}
