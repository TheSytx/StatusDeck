import { toast } from 'sonner';

// Deduplicates repeated notifications by generating a deterministic toast id per message
function toastId(kind: string, message: string): string {
  return `${kind}:${message.trim().toLowerCase().slice(0, 80)}`;
}

export const notify = {
  success(message: string, description?: string): void {
    toast.success(message, {
      id: toastId('success', message),
      description,
      duration: 3200,
    });
  },
  error(message: string, description?: string): void {
    toast.error(message, {
      id: toastId('error', message),
      description,
      duration: 4500,
    });
  },
  info(message: string, description?: string): void {
    toast.info(message, {
      id: toastId('info', message),
      description,
      duration: 3200,
    });
  },
};
