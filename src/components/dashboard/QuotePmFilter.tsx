import { useEffect, useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { fetchQuotePmFilterOptions } from '@/lib/quoteStaffOptions';

export type QuotePmOption = { id: string; name: string };

export function QuotePmFilter({
  value,
  onChange,
  className,
}: {
  value: QuotePmOption | null;
  onChange: (pm: QuotePmOption | null) => void;
  className: string;
}) {
  const [options, setOptions] = useState<QuotePmOption[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    fetchQuotePmFilterOptions()
      .then((rows) => {
        if (cancelled) return;
        setOptions(rows);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => { cancelled = true; };
  }, []);

  return (
    <Select
      value={status === 'ready' ? value?.id ?? 'all' : ''}
      disabled={status !== 'ready'}
      onValueChange={(id) => onChange(options.find((pm) => pm.id === id) ?? null)}
    >
      <SelectTrigger aria-label="篩選主要 PM" className={className}>
        <SelectValue placeholder={status === 'error' ? '未能載入 PM' : '載入 PM…'} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">全部 PM</SelectItem>
        {options.map(({ id, name }) => (
          <SelectItem key={id} value={id}>{name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
