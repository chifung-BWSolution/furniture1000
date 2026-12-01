export type QuickLoginCredentials = {
  email: string;
  password: string;
};

export function isQuickLoginMode(): boolean {
  return import.meta.env.VITE_LOGIN_METHOD === 'quick';
}

export function getQuickLoginCredentials(): QuickLoginCredentials | null {
  if (import.meta.env.VITE_ENABLE_QUICK_LOGIN !== 'true') return null;

  const email = String(import.meta.env.VITE_QUICK_LOGIN_EMAIL || '').trim();
  const password = String(import.meta.env.VITE_QUICK_LOGIN_PASSWORD || '');
  if (!email || !password) return null;

  return { email, password };
}
