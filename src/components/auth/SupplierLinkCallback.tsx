import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';

type CallbackState = 'processing' | 'success' | 'error';

const SLUGS = ['supabase-functions-invite-supplier', 'invite-supplier'];

async function readEdgeError(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.clone === 'function') {
    try {
      const payload = (await ctx.clone().json()) as { error?: string; message?: string };
      if (payload?.error) return payload.error;
      if (payload?.message) return payload.message;
    } catch {
      /* ignore */
    }
  }
  return error instanceof Error ? error.message : '登入連結驗證失敗';
}

export function SupplierLinkCallback() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [state, setState] = useState<CallbackState>('processing');
  const [message, setMessage] = useState('正在驗證廠家登入連結…');
  const [errorDetail, setErrorDetail] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function exchange() {
      const token = searchParams.get('token')?.trim() ?? '';
      if (!token) {
        setState('error');
        setMessage('缺少登入驗證碼');
        setErrorDetail('請使用職員提供的完整連結，或聯絡職員重新產生登入連結。');
        return;
      }

      let lastError = '登入連結驗證失敗';
      let tokens: { access_token?: string; refresh_token?: string } | null = null;

      for (const slug of SLUGS) {
        const { data, error } = await supabase.functions.invoke(slug, {
          body: { action: 'exchange', token },
        });
        if (error) {
          const msg = await readEdgeError(error);
          lastError = msg;
          if (/not found|404/i.test(msg)) continue;
          break;
        }
        const payload = data as {
          error?: string;
          access_token?: string;
          refresh_token?: string;
        } | null;
        if (payload?.error) {
          lastError = payload.error;
          if (/not found|404/i.test(payload.error)) continue;
          break;
        }
        if (payload?.access_token && payload?.refresh_token) {
          tokens = payload;
          break;
        }
        lastError = '無法取得登入憑證，請稍後再試';
        break;
      }

      if (cancelled) return;

      if (!tokens?.access_token || !tokens?.refresh_token) {
        setState('error');
        setMessage('廠家登入失敗');
        setErrorDetail(lastError);
        return;
      }

      const { error: sessionError } = await supabase.auth.setSession({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
      });

      if (cancelled) return;

      if (sessionError) {
        setState('error');
        setMessage('廠家登入失敗');
        setErrorDetail(sessionError.message);
        return;
      }

      setState('success');
      setMessage('登入成功，正在進入系統…');
      setTimeout(() => {
        if (!cancelled) navigate('/', { replace: true });
      }, 600);
    }

    void exchange();
    return () => {
      cancelled = true;
    };
  }, [searchParams, navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-card p-10 text-center">
        {state === 'processing' && (
          <>
            <Loader2 className="mx-auto h-10 w-10 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">{message}</p>
          </>
        )}

        {state === 'success' && (
          <>
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
            <p className="text-sm font-medium text-foreground">{message}</p>
          </>
        )}

        {state === 'error' && (
          <>
            <XCircle className="mx-auto h-10 w-10 text-destructive" />
            <p className="text-sm font-semibold text-foreground">{message}</p>
            <p className="text-xs text-muted-foreground">{errorDetail}</p>
            <button
              type="button"
              onClick={() => navigate('/', { replace: true })}
              className="mt-4 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              返回登入頁
            </button>
          </>
        )}
      </div>
    </div>
  );
}
