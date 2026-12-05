'use client';

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export default function Pager({ meta, onPage }: { meta: PageMeta | null; onPage: (p: number) => void }) {
  if (!meta) return null;
  if (meta.totalPages <= 1) {
    return <div className="pager">Total: {meta.total}</div>;
  }
  return (
    <div className="pager">
      <button type="button" className="g" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
        Prev
      </button>
      <span>
        Page {meta.page} of {meta.totalPages} ({meta.total} total)
      </span>
      <button type="button" className="g" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>
        Next
      </button>
    </div>
  );
}
