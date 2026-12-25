import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { FURNITURE_PRODUCTION_REF, projectRefFromUrl } from '@/lib/pmsProject';

export const opensProductionPms =
  projectRefFromUrl(import.meta.env.VITE_SUPABASE_URL ?? '') === FURNITURE_PRODUCTION_REF;

export async function launchPmsSso(): Promise<void> {
  try {
    const { data, error } = await supabase.functions.invoke<{ tokenHash: string }>(
      'supabase-functions-fds-session-guard',
      { body: { action: 'open_pms', protocol: 'auth-session' } },
    );
    if (error || !data?.tokenHash) throw error ?? new Error('Missing PMS SSO token');

    const form = document.createElement('form');
    form.action = 'https://bwteam-project.com/api/bwf/sso/return';
    form.method = 'POST';
    const token = document.createElement('input');
    token.type = 'hidden';
    token.name = 'token_hash';
    token.value = data.tokenHash;
    form.append(token);
    document.body.append(form);
    try {
      form.submit();
    } finally {
      form.remove();
    }
  } catch {
    toast.error('未能開啟 PMS，請稍後重試。');
  }
}
