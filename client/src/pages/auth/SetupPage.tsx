import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Lock, Mail, User } from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { apiRequest } from '@/lib/api';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';

export function SetupPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const canSubmit =
    name.trim().length >= 2 &&
    email.trim().includes('@') &&
    password.length >= 8 &&
    password === confirmPassword;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await apiRequest('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), email: email.trim(), password }),
      });
      await queryClient.invalidateQueries({ queryKey: ['auth-me'] });
      notify.success('Admin account created', 'Welcome to StatusDeck.');
      navigate('/', { replace: true });
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#09090b] px-4 py-10">
      <div className="w-full max-w-sm rounded-lg border border-[#222226] bg-[#111113] p-6">
        <div className="mb-6 flex flex-col items-start gap-4">
          <BrandLogo />
          <div>
            <h1 className="text-lg font-semibold text-zinc-100">Initial Setup</h1>
            <p className="mt-1 text-xs text-zinc-400">
              Create your local StatusDeck administrator account.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="setup-name" className="block text-xs font-medium text-zinc-300">
              Display Name
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <Input
                id="setup-name"
                required
                autoFocus
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="pl-9"
                placeholder="admin"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="setup-email" className="block text-xs font-medium text-zinc-300">
              Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <Input
                id="setup-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-9"
                placeholder="admin@example.com"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="setup-password" className="block text-xs font-medium text-zinc-300">
              Password (min 8 chars)
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <Input
                id="setup-password"
                type="password"
                required
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-9"
                placeholder="••••••••"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="setup-confirm" className="block text-xs font-medium text-zinc-300">
              Confirm Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <Input
                id="setup-confirm"
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="pl-9"
                placeholder="••••••••"
              />
            </div>
            {confirmPassword.length > 0 && confirmPassword !== password && (
              <p className="text-xs text-[#ef4444]">Passwords do not match.</p>
            )}
          </div>

          <Button type="submit" className="h-9 w-full" disabled={!canSubmit || submitting}>
            {submitting && <Spinner />}
            {submitting ? 'Creating account...' : 'Create Administrator Account'}
          </Button>
        </form>
      </div>
    </div>
  );
}
