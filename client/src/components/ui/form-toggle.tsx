import { HelpCircle } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface FormToggleFieldProps {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  helpText?: string;
  onLabel?: string;
  offLabel?: string;
}

export function FormToggleField({
  label,
  checked,
  onCheckedChange,
  helpText,
  onLabel = 'Enabled',
  offLabel = 'Disabled',
}: FormToggleFieldProps) {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5">
        <span className="block text-xs font-medium leading-none text-zinc-300">{label}</span>
        {helpText && (
          <Tooltip delayDuration={150}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={helpText}
                className="inline-flex text-zinc-500 transition-colors hover:text-zinc-300"
              >
                <HelpCircle className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs">
              {helpText}
            </TooltipContent>
          </Tooltip>
        )}
      </div>
      <div className="flex h-9 w-full items-center justify-between rounded-md border border-[#222226] bg-[#111113] px-3">
        <span className="truncate text-xs text-zinc-300">
          {checked ? onLabel : offLabel}
        </span>
        <Switch checked={checked} onCheckedChange={onCheckedChange} />
      </div>
    </div>
  );
}
