import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, KeyRound, Lock, Mail, ShieldCheck } from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { apiRequest } from '@/lib/api';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';

interface LoginResponse {
  requiresTwoFactor?: boolean;
  mfaToken?: string;
  user?: { id: string; name: string; email: string; totpEnabled?: boolean };
}

interface LoginPageProps {
  redirectTo?: string;
  privateNotice?: string;
}

function resolveSafeRedirect(raw: string | null | undefined, fallback = '/'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/login')) {
    return fallback;
  }
  return trimmed;
}

export function LoginPage({ redirectTo, privateNotice }: LoginPageProps = {}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const targetPath = resolveSafeRedirect(searchParams.get('next') ?? redirectTo, '/');
  const effectiveNotice =
    privateNotice ||
    (targetPath.startsWith('/s/')
      ? 'This status page is private. Sign in with your administrator account to view it.'
      : undefined);

  const completeLogin = async () => {
    await Promise.all([
      queryClient.refetchQueries({ queryKey: ['auth-me'] }),
      queryClient.refetchQueries({ queryKey: ['resolve-host'] }),
      queryClient.invalidateQueries({ queryKey: ['public-status'] }),
      queryClient.invalidateQueries({ queryKey: ['public-status-history'] }),
      queryClient.invalidateQueries({ queryKey: ['public-incident'] }),
    ]);
    navigate(targetPath, { replace: true });
  };

  const canSubmitCredentials = email.trim().includes('@') && password.length > 0;
  const canSubmitMfa = mfaCode.trim().length >= 6;

  const handleCredentialsSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmitCredentials) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<LoginResponse>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });

      if (res.requiresTwoFactor && res.mfaToken) {
        setMfaToken(res.mfaToken);
        setMfaCode('');
        return;
      }

      await completeLogin();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Invalid credentials');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!mfaToken || !canSubmitMfa) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{ usedRecoveryCode?: boolean }>('/api/auth/login/2fa', {
        method: 'POST',
        body: JSON.stringify({ mfaToken, code: mfaCode.trim() }),
      });
      if (res.usedRecoveryCode) {
        notify.info('Signed in using a one-time recovery code');
      }
      await completeLogin();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Invalid verification code');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#09090b] px-4 py-10">
      <div className="w-full max-w-sm rounded-lg border border-[#222226] bg-[#111113] p-6">
        <div className="mb-6 flex flex-col items-start gap-4">
          <BrandLogo />
          {!mfaToken ? (
            <div>
              <h1 className="text-lg font-semibold text-zinc-100">Sign In</h1>
              <p className="mt-1 text-xs text-zinc-400">
                {effectiveNotice ?? 'Authenticate to access your StatusDeck control panel.'}
              </p>
            </div>
          ) : (
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#05d7a0]" />
                <h1 className="text-lg font-semibold text-zinc-100">Two-Factor Verification</h1>
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                Enter the 6-digit code from your authenticator app or a one-time recovery code.
              </p>
            </div>
          )}
        </div>

        {!mfaToken ? (
          <form onSubmit={handleCredentialsSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="login-email" className="block text-xs font-medium text-zinc-300">
                Email
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <Input
                  id="login-email"
                  type="email"
                  required
                  autoFocus
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-9"
                  placeholder="admin@example.com"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="block text-xs font-medium text-zinc-300">
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <Input
                  id="login-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-9"
                  placeholder="••••••••"
                />
              </div>
            </div>

            <Button type="submit" className="h-9 w-full" disabled={!canSubmitCredentials || submitting}>
              {submitting && <Spinner />}
              {submitting ? 'Signing in...' : 'Sign In'}
            </Button>
          </form>
        ) : (
          <form onSubmit={handleMfaSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="login-mfa-code" className="block text-xs font-medium text-zinc-300">
                Authentication / Recovery Code
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <Input
                  id="login-mfa-code"
                  type="text"
                  required
                  autoFocus
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  className="pl-9 font-mono tracking-widest"
                  placeholder="123456 or XXXX-XXXX"
                />
              </div>
            </div>

            <Button type="submit" className="h-9 w-full" disabled={!canSubmitMfa || submitting}>
              {submitting && <Spinner />}
              {submitting ? 'Verifying...' : 'Verify & Sign In'}
            </Button>

            <button
              type="button"
              onClick={() => {
                setMfaToken(null);
                setMfaCode('');
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 text-xs text-zinc-400 transition-colors hover:text-zinc-200"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to password sign-in
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
