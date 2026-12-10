import { useEffect, useState, type FormEvent } from 'react';
import { Bell, Check, ChevronDown, Code2, Mail, Rss, Webhook } from 'lucide-react';
import {
  DEFAULT_UPDATE_CHANNELS,
  getPublicDictionary,
  type PublicLocale,
  type UpdateChannelType,
} from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Spinner } from '@/components/ui/spinner';

interface GetUpdatesMenuProps {
  slug: string;
  locale: PublicLocale;
  isLight: boolean;
  brandColor: string;
  enabledChannels?: UpdateChannelType[];
}

export function GetUpdatesMenu({
  slug,
  locale,
  isLight,
  brandColor,
  enabledChannels = [...DEFAULT_UPDATE_CHANNELS],
}: GetUpdatesMenuProps) {
  const dict = getPublicDictionary(locale);
  const hasEmail = enabledChannels.includes('email');
  const hasWebhook = enabledChannels.includes('webhook');
  const hasRss = enabledChannels.includes('rss');
  const hasJson = enabledChannels.includes('json');
  const hasSubscribeForm = hasEmail || hasWebhook;
  const hasFeeds = hasRss || hasJson;

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'email' | 'webhook'>(hasEmail ? 'email' : 'webhook');
  const [endpoint, setEndpoint] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (mode === 'email' && !hasEmail && hasWebhook) {
      setMode('webhook');
    } else if (mode === 'webhook' && !hasWebhook && hasEmail) {
      setMode('email');
    }
  }, [hasEmail, hasWebhook, mode]);

  if (!hasSubscribeForm && !hasFeeds) {
    return null;
  }

  const handleSubscribe = async (e: FormEvent) => {
    e.preventDefault();
    if (!endpoint.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/v1/public/${slug}/subscribe`, {
        method: 'POST',
        body: JSON.stringify({ type: mode, endpoint: endpoint.trim() }),
      });
      setFeedback({ type: 'ok', text: dict.header.subscribedSuccess });
      setEndpoint('');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Subscription failed',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'group inline-flex h-9 items-center gap-2 rounded-md border px-3.5 text-sm font-medium transition-colors',
            isLight
              ? 'border-zinc-200 bg-white text-zinc-900 hover:bg-zinc-50'
              : 'border-[#222226] bg-[#111113] text-zinc-100 hover:bg-[#18181b]',
          )}
        >
          <Bell className="h-4 w-4" style={{ color: brandColor }} />
          <span>{dict.header.getUpdates}</span>
          <ChevronDown className="h-3.5 w-3.5 text-zinc-400 transition-transform duration-200 group-data-[state=open]:rotate-180" />
        </button>
      </PopoverTrigger>

      <PopoverContent
        className={cn(
          'w-80 p-4',
          isLight
            ? 'border-zinc-200 bg-white text-zinc-900'
            : 'border-[#222226] bg-[#111113] text-zinc-100',
        )}
      >
        {hasSubscribeForm && (
          <>
            {hasEmail && hasWebhook ? (
              <div
                className={cn(
                  'mb-3 grid grid-cols-2 rounded-md border p-0.5',
                  isLight ? 'border-zinc-200 bg-zinc-100' : 'border-[#222226] bg-[#09090b]',
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMode('email');
                    setFeedback(null);
                  }}
                  className={cn(
                    'flex h-7 items-center justify-center gap-1.5 rounded text-xs font-medium transition-colors',
                    mode === 'email'
                      ? isLight
                        ? 'bg-white text-zinc-900 shadow-sm'
                        : 'bg-[#18181b] text-zinc-100'
                      : 'text-zinc-500 hover:text-zinc-700',
                  )}
                >
                  <Mail className="h-3.5 w-3.5" />
                  Email
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('webhook');
                    setFeedback(null);
                  }}
                  className={cn(
                    'flex h-7 items-center justify-center gap-1.5 rounded text-xs font-medium transition-colors',
                    mode === 'webhook'
                      ? isLight
                        ? 'bg-white text-zinc-900 shadow-sm'
                        : 'bg-[#18181b] text-zinc-100'
                      : 'text-zinc-500 hover:text-zinc-700',
                  )}
                >
                  <Webhook className="h-3.5 w-3.5" />
                  Webhook
                </button>
              </div>
            ) : (
              <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                {mode === 'email' ? (
                  <>
                    <Mail className="h-3.5 w-3.5" />
                    <span>{dict.header.subscribeEmail}</span>
                  </>
                ) : (
                  <>
                    <Webhook className="h-3.5 w-3.5" />
                    <span>{dict.header.subscribeWebhook}</span>
                  </>
                )}
              </div>
            )}

            <form onSubmit={handleSubscribe} className="space-y-2.5">
              <input
                type={mode === 'email' ? 'email' : 'url'}
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
                placeholder={
                  mode === 'email' ? dict.header.emailPlaceholder : dict.header.webhookPlaceholder
                }
                required
                className={cn(
                  'flex h-9 w-full rounded-md border px-3 text-sm outline-none transition-colors',
                  isLight
                    ? 'border-zinc-200 bg-white text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400'
                    : 'border-[#222226] bg-[#09090b] text-zinc-100 placeholder:text-zinc-500 focus:border-[#10b981]',
                )}
              />

              <button
                type="submit"
                disabled={!endpoint.trim() || submitting}
                className="flex h-9 w-full items-center justify-center gap-2 rounded-md text-sm font-semibold text-white transition-opacity disabled:opacity-50"
                style={{ backgroundColor: brandColor, color: '#09090b' }}
              >
                {submitting && <Spinner />}
                {dict.header.subscribeButton}
              </button>

              {feedback && (
                <div
                  className={cn(
                    'flex items-center gap-1.5 text-xs',
                    feedback.type === 'ok' ? 'text-[#10b981]' : 'text-[#ef4444]',
                  )}
                >
                  {feedback.type === 'ok' && <Check className="h-3.5 w-3.5" />}
                  <span>{feedback.text}</span>
                </div>
              )}

              {mode === 'email' && (
                <p className="text-[11px] text-zinc-500">{dict.header.unsubscribeInfo}</p>
              )}
            </form>
          </>
        )}

        {hasFeeds && (
          <div
            className={cn(
              'space-y-1',
              hasSubscribeForm &&
                cn('mt-3.5 border-t pt-3', isLight ? 'border-zinc-200' : 'border-[#222226]'),
            )}
          >
            {hasRss && (
              <a
                href={`/s/${slug}/rss.xml`}
                target="_blank"
                rel="noreferrer"
                className={cn(
                  'flex items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium transition-colors',
                  isLight
                    ? 'text-zinc-700 hover:bg-zinc-100'
                    : 'text-zinc-300 hover:bg-[#18181b]',
                )}
              >
                <Rss className="h-3.5 w-3.5 text-[#f59e0b]" />
                {dict.header.rssFeed}
              </a>
            )}
            {hasJson && (
              <a
                href={`/s/${slug}/status.json`}
                target="_blank"
                rel="noreferrer"
                className={cn(
                  'flex items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium transition-colors',
                  isLight
                    ? 'text-zinc-700 hover:bg-zinc-100'
                    : 'text-zinc-300 hover:bg-[#18181b]',
                )}
              >
                <Code2 className="h-3.5 w-3.5 text-[#38bdf8]" />
                {dict.header.jsonApi}
              </a>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
