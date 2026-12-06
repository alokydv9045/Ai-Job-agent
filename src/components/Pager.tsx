'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './ui/button';

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export default function Pager({ meta, onPage }: { meta: PageMeta | null; onPage: (p: number) => void }) {
  if (!meta) return null;
  if (meta.totalPages <= 1) {
    return <div className="mt-3 text-xs text-slate-500 dark:text-slate-400">Total: {meta.total}</div>;
  }
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
      <span>
        Page <b className="text-slate-900 dark:text-slate-100">{meta.page}</b> of {meta.totalPages} ({meta.total} total)
      </span>
      <div className="flex items-center gap-1.5">
        <Button type="button" variant="outline" size="sm" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
          <ChevronLeft className="h-3.5 w-3.5" /> Prev
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={meta.page >= meta.totalPages}
          onClick={() => onPage(meta.page + 1)}
        >
          Next <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
