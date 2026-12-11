import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Search, Trash2, Users, Webhook } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';

interface SubscriberRow {
  id: string;
  statusPageId: string;
  statusPageName: string;
  statusPageSlug: string;
  type: 'email' | 'webhook';
  endpoint: string;
  createdAt: number;
}

export function SubscribersPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<SubscriberRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['subscribers'],
    queryFn: () => apiRequest<{ subscribers: SubscriberRow[] }>('/api/subscribers'),
  });

  const subs = data?.subscribers ?? [];
  const filtered = subs.filter((s) =>
    `${s.endpoint} ${s.statusPageName}`.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/subscribers/${deleteTarget.id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['subscribers'] });
      notify.success('Subscriber removed');
      setDeleteTarget(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to remove subscriber');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Subscribers</h1>
        <p className="mt-0.5 text-xs text-zinc-400">
          Visitors subscribed to email or webhook notifications across your public status pages.
        </p>
      </div>

      {subs.length > 0 && (
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search subscribers..."
            className="pl-9"
          />
        </div>
      )}

      <div className="rounded-lg border border-[#222226] bg-[#111113] overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-14">
            <Spinner className="text-[#05d7a0]" />
          </div>
        ) : subs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
            <Users className="h-8 w-8 text-zinc-600" />
            <h3 className="mt-3 text-sm font-medium text-zinc-200">No subscribers yet</h3>
            <p className="mt-1 max-w-sm text-xs text-zinc-500">
              Visitors can subscribe via the &ldquo;Get Updates&rdquo; menu on any public status page.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#222226] text-[10px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Endpoint</th>
                  <th className="px-4 py-2.5 font-medium">Status Page</th>
                  <th className="px-4 py-2.5 font-medium">Subscribed</th>
                  <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222226]">
                {filtered.map((sub) => (
                  <tr key={sub.id} className="hover:bg-[#18181b]">
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 rounded border border-[#222226] bg-[#09090b] px-2 py-0.5 text-xs text-zinc-300 capitalize">
                        {sub.type === 'email' ? (
                          <Mail className="h-3.5 w-3.5 text-[#05d7a0]" />
                        ) : (
                          <Webhook className="h-3.5 w-3.5 text-[#38bdf8]" />
                        )}
                        {sub.type}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-zinc-200">{sub.endpoint}</td>
                    <td className="px-4 py-3 text-xs text-zinc-400">{sub.statusPageName}</td>
                    <td className="px-4 py-3 text-xs text-zinc-500">
                      {formatDateTime(sub.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-zinc-500 hover:text-[#ef4444]"
                        onClick={() => setDeleteTarget(sub)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Remove Subscriber"
        description={`Remove "${deleteTarget?.endpoint}" from ${deleteTarget?.statusPageName}?`}
        confirmLabel="Remove"
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}
