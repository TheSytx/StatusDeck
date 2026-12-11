import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  Send,
  Server,
  Settings2,
  Shield,
  ShieldCheck,
  ShieldOff,
  Tag,
  Trash2,
} from 'lucide-react';
import type {
  DomainProvider,
  TwoFactorStatusResponse,
  VersionCheckResponse,
} from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { FormToggleField } from '@/components/ui/form-toggle';
import { Input, Label } from '@/components/ui/input';
import { PageTabs, type PageTabItem } from '@/components/ui/page-tabs';
import { Spinner } from '@/components/ui/spinner';
import { UnsavedChangesBar } from '@/components/ui/unsaved-changes-bar';

interface SettingsPayload {
  instanceName: string;
  publicBaseUrl: string;
  dataRetentionDays: number;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpFrom: string;
  smtpSecure: boolean;
  hasSmtpPass: boolean;
  prometheusEnabled: boolean;
  prometheusToken: string;
  domainProvider: DomainProvider;
  domainCnameTarget: string;
  domainAdminHostname: string;
  cfAccountId: string;
  cfTunnelId: string;
  cfTunnelServiceUrl: string;
  cfAutoDns: boolean;
  cfZoneId: string;
  hasCfApiToken: boolean;
  effectiveCnameTarget: string;
  blockPrivateTargets: boolean;
  maxConcurrentChecks: number;
  disableUpdateCheck: boolean;
}

interface TotpSetupState {
  secret: string;
  otpauthUri: string;
  qrCodeDataUrl: string;
}

const VALID_TABS = ['general', 'domains', 'email', 'security', 'system'] as const;
type SettingsTab = (typeof VALID_TABS)[number];

const SETTINGS_TABS: PageTabItem[] = [
  { to: '/settings/general', label: 'General', icon: Settings2, end: true },
  { to: '/settings/domains', label: 'Domains', icon: Globe, end: true },
  { to: '/settings/email', label: 'Email (SMTP)', icon: Mail, end: true },
  { to: '/settings/security', label: 'Security', icon: ShieldCheck, end: true },
  { to: '/settings/system', label: 'Metrics & System', icon: Activity, end: true },
];

const DOMAIN_PROVIDER_OPTIONS: Array<{
  value: DomainProvider;
  label: string;
  badge: string;
  description: string;
  icon: typeof Globe;
}> = [
  {
    value: 'manual',
    label: 'Manual / Reverse Proxy',
    badge: 'Default',
    description: 'Use your own Nginx, Traefik, Caddy, or manual Cloudflare Tunnel.',
    icon: Server,
  },
  {
    value: 'caddy_auto_tls',
    label: 'Auto-TLS Sidecar (Caddy)',
    badge: 'Zero Config',
    description: 'Automatic Let’s Encrypt SSL for unlimited domains via --profile tls.',
    icon: Lock,
  },
  {
    value: 'cloudflare_tunnel',
    label: 'Cloudflare Tunnel',
    badge: 'No Ports',
    description: 'Auto-sync tunnel ingress rules & DNS CNAMEs with zero port forwarding.',
    icon: Cloud,
  },
  {
    value: 'cloudflare_saas',
    label: 'Cloudflare for SaaS',
    badge: 'Single CNAME',
    description: 'Custom Hostnames API for external/client domains via one CNAME target.',
    icon: Globe,
  },
];

function normalizeSettings(s: SettingsPayload): SettingsPayload {
  return {
    ...s,
    instanceName: s.instanceName ?? 'StatusDeck',
    publicBaseUrl: s.publicBaseUrl ?? '',
    dataRetentionDays: Number(s.dataRetentionDays) || 7,
    smtpHost: s.smtpHost ?? '',
    smtpPort: Number(s.smtpPort) || 587,
    smtpUser: s.smtpUser ?? '',
    smtpFrom: s.smtpFrom ?? '',
    smtpSecure: Boolean(s.smtpSecure),
    prometheusEnabled: Boolean(s.prometheusEnabled),
    prometheusToken: s.prometheusToken ?? '',
    domainProvider: s.domainProvider || 'manual',
    domainCnameTarget: s.domainCnameTarget ?? '',
    domainAdminHostname: s.domainAdminHostname ?? '',
    cfAccountId: s.cfAccountId ?? '',
    cfTunnelId: s.cfTunnelId ?? '',
    cfTunnelServiceUrl: s.cfTunnelServiceUrl || 'http://statusdeck:3000',
    cfAutoDns: s.cfAutoDns !== undefined ? Boolean(s.cfAutoDns) : true,
    cfZoneId: s.cfZoneId ?? '',
    hasCfApiToken: Boolean(s.hasCfApiToken),
    effectiveCnameTarget: s.effectiveCnameTarget ?? '',
  };
}

function serializeGeneralSettings(s: SettingsPayload): string {
  return JSON.stringify({
    instanceName: s.instanceName ?? '',
    publicBaseUrl: s.publicBaseUrl ?? '',
    dataRetentionDays: Number(s.dataRetentionDays) || 7,
    prometheusEnabled: Boolean(s.prometheusEnabled),
  });
}

function serializeDomainSettings(s: SettingsPayload, cfToken: string): string {
  return JSON.stringify({
    domainProvider: s.domainProvider || 'manual',
    domainCnameTarget: (s.domainCnameTarget ?? '').trim().toLowerCase(),
    domainAdminHostname: (s.domainAdminHostname ?? '').trim().toLowerCase(),
    cfAccountId: (s.cfAccountId ?? '').trim(),
    cfTunnelId: (s.cfTunnelId ?? '').trim(),
    cfTunnelServiceUrl: (s.cfTunnelServiceUrl ?? '').trim(),
    cfAutoDns: Boolean(s.cfAutoDns),
    cfZoneId: (s.cfZoneId ?? '').trim(),
    cfApiToken: cfToken,
  });
}

function serializeSmtpSettings(s: SettingsPayload, pass: string): string {
  return JSON.stringify({
    smtpHost: s.smtpHost ?? '',
    smtpPort: Number(s.smtpPort) || 587,
    smtpUser: s.smtpUser ?? '',
    smtpFrom: s.smtpFrom ?? '',
    smtpSecure: Boolean(s.smtpSecure),
    smtpPass: pass,
  });
}

export function SettingsPage() {
  const params = useParams();
  const splat = (params['*'] || '').replace(/\/+$/, '');
  const isValidTab = VALID_TABS.includes(splat as SettingsTab);
  const activeTab: SettingsTab = isValidTab ? (splat as SettingsTab) : 'general';

  const queryClient = useQueryClient();
  const [form, setForm] = useState<SettingsPayload | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<SettingsPayload | null>(null);
  const [smtpPass, setSmtpPass] = useState('');
  const [cfApiToken, setCfApiToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [testingDomainProvider, setTestingDomainProvider] = useState(false);
  const [clearingCfToken, setClearingCfToken] = useState(false);
  const [domainTestSummary, setDomainTestSummary] = useState<string | null>(null);

  // Prometheus token visibility & rotate
  const [showPromToken, setShowPromToken] = useState(false);
  const [rotatingPromToken, setRotatingPromToken] = useState(false);

  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [checkingVersion, setCheckingVersion] = useState(false);

  // 2FA TOTP management state
  const [totpSetup, setTotpSetup] = useState<TotpSetupState | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [starting2fa, setStarting2fa] = useState(false);
  const [verifying2fa, setVerifying2fa] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disableMode, setDisableMode] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [disabling2fa, setDisabling2fa] = useState(false);
  const [regenMode, setRegenMode] = useState(false);
  const [regenPassword, setRegenPassword] = useState('');
  const [regenerating, setRegenerating] = useState(false);

  const { data: settingsData, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiRequest<{ settings: SettingsPayload }>('/api/settings'),
  });

  const { data: versionData } = useQuery({
    queryKey: ['system-version'],
    queryFn: () => apiRequest<VersionCheckResponse>('/api/system/version'),
  });

  const { data: twoFactorData } = useQuery({
    queryKey: ['auth-2fa-status'],
    queryFn: () => apiRequest<TwoFactorStatusResponse>('/api/auth/2fa/status'),
  });

  const generalDirty = useMemo(() => {
    if (!form || !savedSnapshot) return false;
    return serializeGeneralSettings(form) !== serializeGeneralSettings(savedSnapshot);
  }, [form, savedSnapshot]);

  const domainDirty = useMemo(() => {
    if (!form || !savedSnapshot) return false;
    return serializeDomainSettings(form, cfApiToken) !== serializeDomainSettings(savedSnapshot, '');
  }, [form, savedSnapshot, cfApiToken]);

  const smtpDirty = useMemo(() => {
    if (!form || !savedSnapshot) return false;
    return serializeSmtpSettings(form, smtpPass) !== serializeSmtpSettings(savedSnapshot, '');
  }, [form, savedSnapshot, smtpPass]);

  const isDirty = generalDirty || domainDirty || smtpDirty;
  const isDirtyRef = useRef(false);
  isDirtyRef.current = isDirty;

  useEffect(() => {
    if (settingsData?.settings) {
      const normalized = normalizeSettings(settingsData.settings);
      setSavedSnapshot(normalized);
      if (!isDirtyRef.current) {
        setForm(normalizeSettings(normalized));
      }
    }
  }, [settingsData?.settings]);

  if (!isValidTab) {
    return <Navigate to="/settings/general" replace />;
  }

  const copyText = (text: string, label = 'Copied to clipboard') => {
    void navigator.clipboard.writeText(text);
    notify.success(label);
  };

  const handleDiscard = () => {
    if (!savedSnapshot) return;
    setForm(normalizeSettings(savedSnapshot));
    setSmtpPass('');
    setCfApiToken('');
    setDomainTestSummary(null);
  };

  const handleSaveAll = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!form || !isDirty) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {};
      if (generalDirty) {
        payload.instanceName = form.instanceName;
        payload.publicBaseUrl = form.publicBaseUrl;
        payload.dataRetentionDays = form.dataRetentionDays;
        payload.prometheusEnabled = form.prometheusEnabled;
      }
      if (domainDirty) {
        payload.domainProvider = form.domainProvider;
        payload.domainCnameTarget = form.domainCnameTarget;
        payload.domainAdminHostname = form.domainAdminHostname;
        payload.cfAccountId = form.cfAccountId;
        payload.cfTunnelId = form.cfTunnelId;
        payload.cfTunnelServiceUrl = form.cfTunnelServiceUrl;
        payload.cfAutoDns = form.cfAutoDns;
        payload.cfZoneId = form.cfZoneId;
        if (cfApiToken.trim().length > 0) {
          payload.cfApiToken = cfApiToken.trim();
        }
      }
      if (smtpDirty) {
        payload.smtpHost = form.smtpHost;
        payload.smtpPort = form.smtpPort;
        payload.smtpUser = form.smtpUser;
        payload.smtpFrom = form.smtpFrom;
        payload.smtpSecure = form.smtpSecure;
        if (smtpPass.length > 0) {
          payload.smtpPass = smtpPass;
        }
      }

      await apiRequest('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });

      isDirtyRef.current = false;
      setSmtpPass('');
      setCfApiToken('');
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      await queryClient.invalidateQueries({ queryKey: ['domain-config-summary'] });
      notify.success('Settings saved');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleTestDomainProvider = async () => {
    if (!form) return;
    setTestingDomainProvider(true);
    setDomainTestSummary(null);
    try {
      const res = await apiRequest<{ ok: boolean; summary: string }>('/api/settings/domains/test', {
        method: 'POST',
        body: JSON.stringify({
          domainProvider: form.domainProvider,
          cfAccountId: form.cfAccountId,
          cfTunnelId: form.cfTunnelId,
          cfZoneId: form.cfZoneId,
          ...(cfApiToken.trim() ? { cfApiToken: cfApiToken.trim() } : {}),
        }),
      });
      setDomainTestSummary(res.summary);
      notify.success('Connection verified', res.summary);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Connection test failed');
    } finally {
      setTestingDomainProvider(false);
    }
  };

  const handleClearCfToken = async () => {
    setClearingCfToken(true);
    try {
      await apiRequest('/api/settings/cloudflare-token', { method: 'DELETE' });
      setCfApiToken('');
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      await queryClient.invalidateQueries({ queryKey: ['domain-config-summary'] });
      notify.success('Cloudflare API token removed');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to remove token');
    } finally {
      setClearingCfToken(false);
    }
  };

  const handleRotatePromToken = async () => {
    setRotatingPromToken(true);
    try {
      const res = await apiRequest<{ token: string }>('/api/settings/prometheus-token/rotate', {
        method: 'POST',
      });
      setForm((prev) => (prev ? { ...prev, prometheusToken: res.token } : prev));
      setSavedSnapshot((prev) => (prev ? { ...prev, prometheusToken: res.token } : prev));
      setShowPromToken(true);
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      notify.success('Prometheus token rotated');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to rotate token');
    } finally {
      setRotatingPromToken(false);
    }
  };

  const handleTestSmtp = async () => {
    if (!form) return;
    setTestingSmtp(true);
    try {
      const res = await apiRequest<{ ok: boolean; sentTo: string }>(
        '/api/settings/test-smtp',
        {
          method: 'POST',
          body: JSON.stringify({
            smtpHost: form.smtpHost,
            smtpPort: form.smtpPort,
            smtpUser: form.smtpUser,
            smtpFrom: form.smtpFrom,
            smtpSecure: form.smtpSecure,
            ...(smtpPass ? { smtpPass } : {}),
          }),
        },
      );
      notify.success('Test email sent', `Delivered to ${res.sentTo}`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'SMTP test failed');
    } finally {
      setTestingSmtp(false);
    }
  };

  const handleUpdatePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!currentPassword || newPassword.length < 8) return;
    setUpdatingPassword(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      notify.success('Password updated', 'Your administrator password has been changed.');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Password change failed');
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleStart2fa = async () => {
    setStarting2fa(true);
    try {
      const setup = await apiRequest<TotpSetupState>('/api/auth/2fa/setup', { method: 'POST' });
      setTotpSetup(setup);
      setTotpVerifyCode('');
      setRecoveryCodes(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Could not initialize 2FA');
    } finally {
      setStarting2fa(false);
    }
  };

  const handleVerify2fa = async (e: FormEvent) => {
    e.preventDefault();
    if (totpVerifyCode.trim().length < 6) return;
    setVerifying2fa(true);
    try {
      const res = await apiRequest<{ enabled: boolean; recoveryCodes: string[] }>(
        '/api/auth/2fa/verify',
        {
          method: 'POST',
          body: JSON.stringify({ code: totpVerifyCode.trim() }),
        },
      );
      setTotpSetup(null);
      setTotpVerifyCode('');
      setRecoveryCodes(res.recoveryCodes);
      await queryClient.invalidateQueries({ queryKey: ['auth-2fa-status'] });
      await queryClient.invalidateQueries({ queryKey: ['auth-me'] });
      notify.success('Two-factor authentication enabled');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Invalid verification code');
    } finally {
      setVerifying2fa(false);
    }
  };

  const handleDisable2fa = async (e: FormEvent) => {
    e.preventDefault();
    if (!disablePassword || disableCode.trim().length < 6) return;
    setDisabling2fa(true);
    try {
      await apiRequest('/api/auth/2fa/disable', {
        method: 'POST',
        body: JSON.stringify({ password: disablePassword, code: disableCode.trim() }),
      });
      setDisableMode(false);
      setDisablePassword('');
      setDisableCode('');
      setRecoveryCodes(null);
      await queryClient.invalidateQueries({ queryKey: ['auth-2fa-status'] });
      await queryClient.invalidateQueries({ queryKey: ['auth-me'] });
      notify.success('Two-factor authentication disabled');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to disable 2FA');
    } finally {
      setDisabling2fa(false);
    }
  };

  const handleRegenerateRecovery = async (e: FormEvent) => {
    e.preventDefault();
    if (!regenPassword) return;
    setRegenerating(true);
    try {
      const res = await apiRequest<{ recoveryCodes: string[] }>('/api/auth/2fa/regenerate-recovery', {
        method: 'POST',
        body: JSON.stringify({ password: regenPassword }),
      });
      setRegenMode(false);
      setRegenPassword('');
      setRecoveryCodes(res.recoveryCodes);
      await queryClient.invalidateQueries({ queryKey: ['auth-2fa-status'] });
      notify.success('New recovery codes generated');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to regenerate codes');
    } finally {
      setRegenerating(false);
    }
  };

  const handleRefreshVersion = async () => {
    setCheckingVersion(true);
    try {
      const fresh = await apiRequest<VersionCheckResponse>('/api/system/version?refresh=true');
      queryClient.setQueryData(['system-version'], fresh);
      notify.info(
        fresh.updateAvailable
          ? `Update available: v${fresh.latestVersion}`
          : 'You are on the latest version',
      );
    } catch {
      notify.error('Could not check for updates');
    } finally {
      setCheckingVersion(false);
    }
  };

  if (isLoading || !form) {
    return (
      <div className="flex items-center justify-center py-16">
        <Spinner className="text-[#05d7a0]" />
      </div>
    );
  }

  const metricsOrigin = form.publicBaseUrl?.trim() || window.location.origin;
  const metricsHost = (() => {
    try {
      return new URL(metricsOrigin).host;
    } catch {
      return window.location.host;
    }
  })();

  const prometheusYaml = `scrape_configs:
  - job_name: 'statusdeck'
    metrics_path: '/metrics'
    authorization:
      type: Bearer
      credentials: '${form.prometheusToken || '<YOUR_PROMETHEUS_TOKEN>'}'
    static_configs:
      - targets: ['${metricsHost}']`;

  return (
    <div className="flex flex-1 flex-col space-y-5">
      <div className="space-y-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Settings</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Instance configuration, global subscriber SMTP, 2FA security, Prometheus metrics, and updates.
          </p>
        </div>

        <PageTabs items={SETTINGS_TABS} ariaLabel="Settings sections" />
      </div>

      {/* Tab 1: General */}
      {activeTab === 'general' && (
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Settings2 className="h-4 w-4 text-[#05d7a0]" />
                <div>
                  <CardTitle>General Configuration</CardTitle>
                  <CardDescription>
                    Instance identity, base URL for links, and raw monitor check retention.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveAll} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label>Instance Name</Label>
                    <Input
                      value={form.instanceName}
                      onChange={(e) => setForm({ ...form, instanceName: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Public Base URL</Label>
                    <Input
                      value={form.publicBaseUrl}
                      onChange={(e) => setForm({ ...form, publicBaseUrl: e.target.value })}
                      placeholder="https://status.example.com"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Raw Check Retention (days)</Label>
                    <Input
                      type="number"
                      min={1}
                      max={30}
                      value={form.dataRetentionDays}
                      onChange={(e) =>
                        setForm({ ...form, dataRetentionDays: Number(e.target.value) || 7 })
                      }
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#05d7a0]" />
                <div>
                  <CardTitle>Runtime Environment</CardTitle>
                  <CardDescription>
                    Read-only security and concurrency flags configured via environment variables.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
                <div className="flex items-center justify-between rounded-md border border-[#222226] bg-[#09090b] px-3 py-2.5">
                  <span className="text-zinc-400">BLOCK_PRIVATE_TARGETS</span>
                  <span className="font-mono text-zinc-200">{String(form.blockPrivateTargets)}</span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-[#222226] bg-[#09090b] px-3 py-2.5">
                  <span className="text-zinc-400">MAX_CONCURRENT_CHECKS</span>
                  <span className="font-mono text-zinc-200">{form.maxConcurrentChecks}</span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-[#222226] bg-[#09090b] px-3 py-2.5">
                  <span className="text-zinc-400">SQLite Mode</span>
                  <span className="font-mono text-[#05d7a0]">WAL · NORMAL · FK ON</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 2: Domains */}
      {activeTab === 'domains' && (
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[#05d7a0]" />
                <div>
                  <CardTitle>Custom Domain Routing &amp; SSL Provider</CardTitle>
                  <CardDescription>
                    Choose how custom domains assigned to individual status pages are routed and issued HTTPS certificates. All methods support unlimited status pages with separate domains.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {DOMAIN_PROVIDER_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = form.domainProvider === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setForm({ ...form, domainProvider: opt.value });
                        setDomainTestSummary(null);
                      }}
                      className={`flex flex-col items-start gap-2 rounded-lg border p-3.5 text-left transition-colors ${
                        active
                          ? 'border-[#05d7a0]/60 bg-[#05d7a0]/5'
                          : 'border-[#222226] bg-[#09090b] hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Icon
                            className={`h-4 w-4 ${active ? 'text-[#05d7a0]' : 'text-zinc-400'}`}
                          />
                          <span className="text-sm font-medium text-zinc-100">{opt.label}</span>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            active
                              ? 'bg-[#05d7a0]/15 text-[#05d7a0]'
                              : 'bg-zinc-800/80 text-zinc-400'
                          }`}
                        >
                          {opt.badge}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-zinc-400">{opt.description}</p>
                    </button>
                  );
                })}
              </div>

              {/* Common CNAME Target */}
              <div className="grid grid-cols-1 gap-4 rounded-md border border-[#222226] bg-[#09090b] p-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>
                    CNAME Target Hostname{' '}
                    <span className="text-zinc-500">
                      ({form.domainProvider === 'cloudflare_tunnel' ? 'optional override' : 'recommended'})
                    </span>
                  </Label>
                  <Input
                    value={form.domainCnameTarget}
                    onChange={(e) => setForm({ ...form, domainCnameTarget: e.target.value })}
                    placeholder={
                      form.domainProvider === 'cloudflare_tunnel' && form.cfTunnelId
                        ? `${form.cfTunnelId}.cfargotunnel.com`
                        : 'domains.example.com'
                    }
                    className="font-mono text-xs"
                  />
                  <p className="text-[11px] text-zinc-500">
                    Shown as the copyable CNAME target in every Status Page&apos;s domain setup and used for DNS target verification.
                  </p>
                </div>

                {form.domainProvider === 'caddy_auto_tls' ? (
                  <div className="space-y-1.5">
                    <Label>Admin Panel Hostname (optional)</Label>
                    <Input
                      value={form.domainAdminHostname}
                      onChange={(e) => setForm({ ...form, domainAdminHostname: e.target.value })}
                      placeholder="monitor.example.com"
                      className="font-mono text-xs"
                    />
                    <p className="text-[11px] text-zinc-500">
                      Allowed by <code className="text-zinc-300">/api/internal/domain-check</code> so Caddy also issues automatic HTTPS for your admin panel.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label>Effective CNAME Target</Label>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 truncate rounded-md border border-[#222226] bg-[#111113] px-3 py-2 font-mono text-xs text-zinc-300">
                        {form.domainCnameTarget.trim() ||
                          (form.domainProvider === 'cloudflare_tunnel' && form.cfTunnelId.trim()
                            ? `${form.cfTunnelId.trim()}.cfargotunnel.com`
                            : form.effectiveCnameTarget || 'Not configured yet')}
                      </code>
                      {(form.domainCnameTarget.trim() || form.effectiveCnameTarget) && (
                        <Button
                          type="button"
                          size="icon"
                          variant="secondary"
                          onClick={() =>
                            copyText(
                              form.domainCnameTarget.trim() || form.effectiveCnameTarget,
                              'CNAME target copied',
                            )
                          }
                          aria-label="Copy CNAME target"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Mode-specific instructions & credentials */}
              {form.domainProvider === 'caddy_auto_tls' && (
                <div className="space-y-3 rounded-md border border-[#222226] bg-[#09090b] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-zinc-200">
                        Zero-Config Auto-TLS Docker Profile
                      </div>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        Start the bundled Caddy On-Demand TLS sidecar once. Every custom domain added to any status page receives automatic Let&apos;s Encrypt HTTPS without touching proxy files.
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        copyText('docker compose --profile tls up -d', 'Command copied')
                      }
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy Command
                    </Button>
                  </div>
                  <pre className="overflow-x-auto rounded border border-[#222226] bg-[#111113] px-3 py-2 font-mono text-xs text-[#05d7a0]">
                    docker compose --profile tls up -d
                  </pre>
                  <p className="text-[11px] text-zinc-500">
                    Requires ports <code className="text-zinc-300">80</code> and{' '}
                    <code className="text-zinc-300">443</code> open on your server. Caddy validates hostnames against{' '}
                    <code className="text-zinc-300">GET /api/internal/domain-check</code>.
                  </p>
                </div>
              )}

              {form.domainProvider === 'cloudflare_tunnel' && (
                <div className="space-y-4 rounded-md border border-[#222226] bg-[#09090b] p-4">
                  <div>
                    <div className="text-xs font-semibold text-zinc-200">
                      Cloudflare Tunnel API Integration (Optional Automation)
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      Automatically manages Tunnel ingress rules (and DNS CNAME records for zones in your Cloudflare account) whenever you save or remove a status page custom domain. Token is encrypted at rest with AES-256-GCM.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>
                        Cloudflare API Token{' '}
                        {form.hasCfApiToken && <span className="text-zinc-500">(saved)</span>}
                      </Label>
                      <div className="flex items-center gap-1.5">
                        <Input
                          type="password"
                          value={cfApiToken}
                          onChange={(e) => setCfApiToken(e.target.value)}
                          placeholder={
                            form.hasCfApiToken
                              ? 'Leave empty to keep existing token'
                              : 'Account:Cloudflare Tunnel:Edit + Zone:DNS:Edit'
                          }
                          className="font-mono text-xs"
                        />
                        {form.hasCfApiToken && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            disabled={clearingCfToken}
                            onClick={() => void handleClearCfToken()}
                            aria-label="Remove saved Cloudflare token"
                            className="text-zinc-500 hover:text-[#ef4444]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label>Cloudflare Account ID</Label>
                      <Input
                        value={form.cfAccountId}
                        onChange={(e) => setForm({ ...form, cfAccountId: e.target.value })}
                        placeholder="32-character hex Account ID"
                        className="font-mono text-xs"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label>Cloudflare Tunnel ID</Label>
                      <Input
                        value={form.cfTunnelId}
                        onChange={(e) => setForm({ ...form, cfTunnelId: e.target.value })}
                        placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                        className="font-mono text-xs"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label>Origin Service URL</Label>
                      <Input
                        value={form.cfTunnelServiceUrl}
                        onChange={(e) => setForm({ ...form, cfTunnelServiceUrl: e.target.value })}
                        placeholder="http://statusdeck:3000"
                        className="font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-2">
                    <FormToggleField
                      label="Auto-manage Cloudflare DNS CNAME"
                      checked={form.cfAutoDns}
                      onCheckedChange={(v) => setForm({ ...form, cfAutoDns: v })}
                      helpText="Create/remove proxied CNAME records automatically when the domain's zone exists in your Cloudflare account."
                    />

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={
                          testingDomainProvider ||
                          (!form.hasCfApiToken && !cfApiToken.trim()) ||
                          !form.cfAccountId.trim() ||
                          !form.cfTunnelId.trim()
                        }
                        onClick={() => void handleTestDomainProvider()}
                      >
                        {testingDomainProvider ? <Spinner /> : <Cloud className="h-3.5 w-3.5" />}
                        Test Tunnel API
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1.5 rounded border border-[#222226] bg-[#111113] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-zinc-400">
                        Optional bundled cloudflared sidecar command
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          copyText(
                            'CLOUDFLARE_TUNNEL_TOKEN=<token> docker compose --profile tunnel up -d',
                            'Command copied',
                          )
                        }
                      >
                        <Copy className="h-3 w-3" />
                        Copy
                      </Button>
                    </div>
                    <pre className="overflow-x-auto font-mono text-[11px] text-zinc-300">
                      CLOUDFLARE_TUNNEL_TOKEN=&lt;token&gt; docker compose --profile tunnel up -d
                    </pre>
                  </div>
                </div>
              )}

              {form.domainProvider === 'cloudflare_saas' && (
                <div className="space-y-4 rounded-md border border-[#222226] bg-[#09090b] p-4">
                  <div>
                    <div className="text-xs font-semibold text-zinc-200">
                      Cloudflare for SaaS (Custom Hostnames)
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      Allow external or client domains from any DNS provider to connect with a single CNAME pointing to your fallback hostname (e.g.{' '}
                      <code className="text-zinc-300">domains.example.com</code>). First 100 custom hostnames are free on Cloudflare.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>
                        Cloudflare API Token{' '}
                        {form.hasCfApiToken && <span className="text-zinc-500">(saved)</span>}
                      </Label>
                      <div className="flex items-center gap-1.5">
                        <Input
                          type="password"
                          value={cfApiToken}
                          onChange={(e) => setCfApiToken(e.target.value)}
                          placeholder={
                            form.hasCfApiToken
                              ? 'Leave empty to keep existing token'
                              : 'Zone:SSL and Certificates:Edit + Zone:Zone:Read'
                          }
                          className="font-mono text-xs"
                        />
                        {form.hasCfApiToken && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            disabled={clearingCfToken}
                            onClick={() => void handleClearCfToken()}
                            aria-label="Remove saved Cloudflare token"
                            className="text-zinc-500 hover:text-[#ef4444]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label>Cloudflare Zone ID</Label>
                      <Input
                        value={form.cfZoneId}
                        onChange={(e) => setForm({ ...form, cfZoneId: e.target.value })}
                        placeholder="32-character hex Zone ID for your SaaS domain"
                        className="font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={
                        testingDomainProvider ||
                        (!form.hasCfApiToken && !cfApiToken.trim()) ||
                        !form.cfZoneId.trim()
                      }
                      onClick={() => void handleTestDomainProvider()}
                    >
                      {testingDomainProvider ? <Spinner /> : <Cloud className="h-3.5 w-3.5" />}
                      Test SaaS API
                    </Button>
                  </div>
                </div>
              )}

              {domainTestSummary && (
                <div className="flex items-center gap-2 rounded-md border border-[#10b981]/30 bg-[#10b981]/10 px-3 py-2 text-xs text-[#10b981]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{domainTestSummary}</span>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 3: Email (SMTP) */}
      {activeTab === 'email' && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-[#05d7a0]" />
              <div>
                <CardTitle>Subscriber Email Delivery (SMTP)</CardTitle>
                <CardDescription>
                  Used for emailing public status page subscribers on incident and maintenance updates. Passwords are encrypted at rest with AES-256-GCM.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveAll} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>SMTP Host</Label>
                  <Input
                    value={form.smtpHost}
                    onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                    placeholder="smtp.example.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>SMTP Port</Label>
                  <Input
                    type="number"
                    value={form.smtpPort}
                    onChange={(e) => setForm({ ...form, smtpPort: Number(e.target.value) || 587 })}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>From Address</Label>
                  <Input
                    value={form.smtpFrom}
                    onChange={(e) => setForm({ ...form, smtpFrom: e.target.value })}
                    placeholder="status@example.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>SMTP Username</Label>
                  <Input
                    value={form.smtpUser}
                    onChange={(e) => setForm({ ...form, smtpUser: e.target.value })}
                    placeholder="Optional username"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>
                    SMTP Password {form.hasSmtpPass && <span className="text-zinc-500">(saved)</span>}
                  </Label>
                  <Input
                    type="password"
                    value={smtpPass}
                    onChange={(e) => setSmtpPass(e.target.value)}
                    placeholder={
                      form.hasSmtpPass
                        ? 'Leave empty to keep existing password'
                        : 'Enter SMTP password'
                    }
                  />
                </div>
                <FormToggleField
                  label="SMTP Security"
                  checked={form.smtpSecure}
                  onCheckedChange={(v) => setForm({ ...form, smtpSecure: v })}
                  helpText="Enable implicit TLS (typically port 465)."
                  onLabel="TLS (465)"
                  offLabel="STARTTLS"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!form.smtpHost.trim() || testingSmtp}
                  onClick={handleTestSmtp}
                >
                  {testingSmtp ? <Spinner /> : <Send className="h-3.5 w-3.5" />}
                  Send Test Email
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Tab 3: Security */}
      {activeTab === 'security' && (
        <div className="space-y-5">
          {/* Two-Factor Authentication (2FA / TOTP) */}
          <Card>
            <CardHeader>
              <div className="flex w-full flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[#05d7a0]" />
                  <div>
                    <CardTitle>Two-Factor Authentication (TOTP)</CardTitle>
                    <CardDescription>
                      Protect your administrator account with an authenticator app (Google Authenticator, 1Password, Bitwarden, Authy) and one-time recovery codes.
                    </CardDescription>
                  </div>
                </div>
                {twoFactorData?.enabled ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#10b981]/30 bg-[#10b981]/10 px-2.5 py-0.5 text-xs font-medium text-[#10b981]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#10b981]" />
                    Active ({twoFactorData.recoveryCodesRemaining} recovery codes left)
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#222226] bg-[#09090b] px-2.5 py-0.5 text-xs text-zinc-400">
                    Not enabled
                  </span>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {recoveryCodes && (
                <div className="space-y-3 rounded-md border border-[#05d7a0]/40 bg-[#09090b] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#05d7a0]">
                        Save Your One-Time Recovery Codes
                      </div>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        Each code can only be used once. Store them in a password manager — they will not be shown again.
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => copyText(recoveryCodes.join('\n'), 'Recovery codes copied')}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy All
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {recoveryCodes.map((c) => (
                      <code
                        key={c}
                        className="rounded border border-[#222226] bg-[#111113] px-2.5 py-1.5 text-center font-mono text-xs text-zinc-100"
                      >
                        {c}
                      </code>
                    ))}
                  </div>
                </div>
              )}

              {!twoFactorData?.enabled && !totpSetup && (
                <div className="flex items-center justify-between gap-4 rounded-md border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="text-xs text-zinc-400">
                    Add a second layer of security to your login screen. Secrets are encrypted with AES-256-GCM.
                  </div>
                  <Button type="button" onClick={() => void handleStart2fa()} disabled={starting2fa}>
                    {starting2fa ? <Spinner /> : <ShieldCheck className="h-3.5 w-3.5" />}
                    Enable 2FA
                  </Button>
                </div>
              )}

              {!twoFactorData?.enabled && totpSetup && (
                <div className="grid grid-cols-1 gap-5 rounded-md border border-[#222226] bg-[#09090b] p-4 md:grid-cols-[auto_1fr]">
                  <div className="flex flex-col items-center gap-2">
                    <div className="rounded-md bg-white p-2">
                      <img src={totpSetup.qrCodeDataUrl} alt="2FA QR Code" className="h-44 w-44" />
                    </div>
                    <span className="text-[11px] text-zinc-500">Scan with authenticator app</span>
                  </div>

                  <form onSubmit={handleVerify2fa} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label>Manual Setup Key (Base32)</Label>
                      <div className="flex items-center gap-2">
                        <code className="flex-1 truncate rounded-md border border-[#222226] bg-[#111113] px-3 py-2 font-mono text-xs text-zinc-200">
                          {totpSetup.secret}
                        </code>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => copyText(totpSetup.secret, 'Secret key copied')}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="settings-totp-verify">Enter 6-Digit Verification Code</Label>
                      <Input
                        id="settings-totp-verify"
                        value={totpVerifyCode}
                        onChange={(e) => setTotpVerifyCode(e.target.value)}
                        placeholder="123456"
                        maxLength={8}
                        className="max-w-xs font-mono tracking-widest"
                        required
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        type="submit"
                        disabled={verifying2fa || totpVerifyCode.trim().length < 6}
                      >
                        {verifying2fa && <Spinner />}
                        Verify &amp; Activate 2FA
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setTotpSetup(null);
                          setTotpVerifyCode('');
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                </div>
              )}

              {twoFactorData?.enabled && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setRegenMode((v) => !v);
                        setDisableMode(false);
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Regenerate Recovery Codes
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => {
                        setDisableMode((v) => !v);
                        setRegenMode(false);
                      }}
                    >
                      <ShieldOff className="h-3.5 w-3.5" />
                      Disable 2FA
                    </Button>
                  </div>

                  {regenMode && (
                    <form
                      onSubmit={handleRegenerateRecovery}
                      className="space-y-3 rounded-md border border-[#222226] bg-[#09090b] p-4"
                    >
                      <div className="text-xs font-medium text-zinc-200">
                        Confirm your password to invalidate old codes and generate 8 new recovery codes.
                      </div>
                      <div className="flex flex-wrap items-end gap-2">
                        <div className="min-w-[200px] flex-1 space-y-1.5">
                          <Label htmlFor="regen-pw">Current Password</Label>
                          <Input
                            id="regen-pw"
                            type="password"
                            value={regenPassword}
                            onChange={(e) => setRegenPassword(e.target.value)}
                            placeholder="Enter password"
                            required
                          />
                        </div>
                        <Button type="submit" disabled={regenerating || !regenPassword}>
                          {regenerating && <Spinner />}
                          Generate New Codes
                        </Button>
                        <Button type="button" variant="secondary" onClick={() => setRegenMode(false)}>
                          Cancel
                        </Button>
                      </div>
                    </form>
                  )}

                  {disableMode && (
                    <form
                      onSubmit={handleDisable2fa}
                      className="space-y-3 rounded-md border border-[#ef4444]/30 bg-[#09090b] p-4"
                    >
                      <div className="text-xs font-medium text-zinc-200">
                        Enter your password and a valid 2FA (or recovery) code to disable two-factor authentication.
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="dis-2fa-pw">Current Password</Label>
                          <Input
                            id="dis-2fa-pw"
                            type="password"
                            value={disablePassword}
                            onChange={(e) => setDisablePassword(e.target.value)}
                            placeholder="Enter password"
                            required
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="dis-2fa-code">2FA or Recovery Code</Label>
                          <Input
                            id="dis-2fa-code"
                            value={disableCode}
                            onChange={(e) => setDisableCode(e.target.value)}
                            placeholder="123456 or XXXX-XXXX"
                            className="font-mono"
                            required
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="submit"
                          variant="destructive"
                          disabled={disabling2fa || !disablePassword || disableCode.trim().length < 6}
                        >
                          {disabling2fa && <Spinner />}
                          Confirm Disable 2FA
                        </Button>
                        <Button type="button" variant="secondary" onClick={() => setDisableMode(false)}>
                          Cancel
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Administrator Password */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-zinc-400" />
                <div>
                  <CardTitle>Administrator Password</CardTitle>
                  <CardDescription>
                    Update the local sign-in password for your admin account.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleUpdatePassword} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="settings-cur-pw">Current Password</Label>
                    <Input
                      id="settings-cur-pw"
                      required
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="settings-new-pw">New Password</Label>
                    <Input
                      id="settings-new-pw"
                      required
                      minLength={8}
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    disabled={updatingPassword || !currentPassword || newPassword.length < 8}
                  >
                    {updatingPassword && <Spinner />}
                    {updatingPassword ? 'Updating...' : 'Update Password'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 4: Metrics & System */}
      {activeTab === 'system' && (
        <div className="space-y-5">
          {/* Prometheus Metrics (/metrics) */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#05d7a0]" />
                <div>
                  <CardTitle>Prometheus Metrics (/metrics)</CardTitle>
                  <CardDescription>
                    Export monitor status, latency, uptime, TLS expiry, and active incident gauges in OpenMetrics / Prometheus format.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormToggleField
                  label="Expose /metrics Endpoint"
                  checked={form.prometheusEnabled}
                  onCheckedChange={(v) => setForm({ ...form, prometheusEnabled: v })}
                  helpText="Disabled by default. Requires Bearer token, Basic Auth, or X-API-Key header."
                  onLabel="Enabled"
                  offLabel="Disabled"
                />

                <div className="space-y-1.5">
                  <Label>Prometheus API Token</Label>
                  <div className="flex items-center gap-1.5">
                    <Input
                      readOnly
                      type={showPromToken ? 'text' : 'password'}
                      value={form.prometheusToken || ''}
                      placeholder={
                        form.prometheusEnabled
                          ? 'Save settings to generate token'
                          : 'Enable endpoint to generate token'
                      }
                      className="font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      disabled={!form.prometheusToken}
                      onClick={() => setShowPromToken((v) => !v)}
                      aria-label="Toggle token visibility"
                    >
                      {showPromToken ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      disabled={!form.prometheusToken}
                      onClick={() => copyText(form.prometheusToken, 'Prometheus token copied')}
                      aria-label="Copy token"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={rotatingPromToken}
                      onClick={() => void handleRotatePromToken()}
                    >
                      {rotatingPromToken ? <Spinner /> : <RefreshCw className="h-3.5 w-3.5" />}
                      Rotate
                    </Button>
                  </div>
                </div>
              </div>

              {form.prometheusEnabled && (
                <div className="space-y-2 rounded-md border border-[#222226] bg-[#09090b] p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-zinc-400">
                      prometheus.yml example ({metricsOrigin}/metrics)
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => copyText(prometheusYaml, 'Prometheus config copied')}
                    >
                      <Copy className="h-3 w-3" />
                      Copy YAML
                    </Button>
                  </div>
                  <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-zinc-300">
                    {prometheusYaml}
                  </pre>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Version & Updates */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Tag className="h-4 w-4 text-[#05d7a0]" />
                <div>
                  <CardTitle>Version &amp; Updates</CardTitle>
                  <CardDescription>
                    Release status cached for 6 hours (disable via DISABLE_UPDATE_CHECK=true).
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2 rounded-md border border-[#222226] bg-[#09090b] p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Current Version</span>
                  <span className="font-mono font-semibold text-zinc-100">
                    v{versionData?.currentVersion ?? '1.0.0'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Latest Release</span>
                  <span className="font-mono text-zinc-200">
                    {versionData?.disabled
                      ? 'Update check disabled'
                      : versionData?.latestVersion
                        ? `v${versionData.latestVersion}`
                        : 'Up to date / unavailable'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Status</span>
                  {versionData?.updateAvailable ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#05d7a0]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#05d7a0]" />
                      Update available
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-zinc-300">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#10b981]" />
                      Current
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                {versionData?.releaseUrl ? (
                  <a
                    href={versionData.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-[#05d7a0] hover:underline"
                  >
                    Release Notes
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span />
                )}

                <Button
                  variant="secondary"
                  disabled={checkingVersion || versionData?.disabled}
                  onClick={handleRefreshVersion}
                >
                  {checkingVersion ? <Spinner /> : <RefreshCw className="h-3.5 w-3.5 shrink-0" />}
                  Check for Updates
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <UnsavedChangesBar
        isDirty={isDirty}
        saving={saving}
        onDiscard={handleDiscard}
        onSave={() => void handleSaveAll()}
      />
    </div>
  );
}
