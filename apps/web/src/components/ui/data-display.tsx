import * as React from 'react';
import {
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  FileUp,
  X,
} from 'lucide-react';
import { ResponsiveContainer } from 'recharts';
import { cn } from '@/lib/utils';
import { Button } from './button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState } from './card-badge';

// DataTable (sortable, paginated, responsive -> stacked cards below 640px)
export interface DataTableColumn<T> {
  key: string;
  header: string;
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
  className?: string;
}

export interface DataTableProps<T> {
  rows: T[];
  columns: DataTableColumn<T>[];
  rowKey: (row: T) => string;
  pageSize?: number;
  /** Enables lightweight windowed virtualization for large unpaginated lists (> 50 rows). */
  virtualize?: boolean;
  estimatedRowHeight?: number;
  emptyTitle?: string;
  emptyDescription?: string;
}

interface MemoRowProps<T> {
  row: T;
  columns: DataTableColumn<T>[];
}

function TableRowInner<T>({ row, columns }: MemoRowProps<T>) {
  return (
    <tr className="hover:bg-surface-subtle/60">
      {columns.map((col) => (
        <td key={col.key} className={cn('px-3.5 py-2.5 text-text', col.className)}>
          {col.render(row)}
        </td>
      ))}
    </tr>
  );
}

const MemoTableRow = React.memo(TableRowInner) as typeof TableRowInner;

function MobileCardRowInner<T>({ row, columns }: MemoRowProps<T>) {
  return (
    <Card className="p-3.5">
      <dl className="space-y-2">
        {columns.map((col) => (
          <div key={col.key} className="flex items-start justify-between gap-3 text-[13px]">
            <dt className="shrink-0 font-medium text-muted">{col.header}</dt>
            <dd className="min-w-0 text-end text-text">{col.render(row)}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

const MemoMobileCardRow = React.memo(MobileCardRowInner) as typeof MobileCardRowInner;

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  pageSize = 8,
  virtualize = false,
  estimatedRowHeight = 46,
  emptyTitle = 'No records found',
  emptyDescription,
}: DataTableProps<T>) {
  const [sortKey, setSortKey] = React.useState<string | null>(null);
  const [sortDir, setSortDir] = React.useState<'asc' | 'desc'>('asc');
  const [page, setPage] = React.useState(1);
  const [scrollTop, setScrollTop] = React.useState(0);

  const sorted = React.useMemo(() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col || !col.sortValue) return rows;
    const getVal = col.sortValue;
    return [...rows].sort((a, b) => {
      const va = getVal(a);
      const vb = getVal(b);
      if (va === vb) return 0;
      const cmp = va > vb ? 1 : -1;
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [rows, columns, sortKey, sortDir]);

  const useWindowing = virtualize && sorted.length > 50;
  const totalPages = useWindowing ? 1 : Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, totalPages);

  const viewportHeight = 420;
  const overscan = 6;
  const startIdx = useWindowing
    ? Math.max(0, Math.floor(scrollTop / estimatedRowHeight) - overscan)
    : (safePage - 1) * pageSize;
  const endIdx = useWindowing
    ? Math.min(
        sorted.length,
        Math.ceil((scrollTop + viewportHeight) / estimatedRowHeight) + overscan,
      )
    : safePage * pageSize;

  const visibleRows = React.useMemo(
    () => sorted.slice(startIdx, endIdx),
    [sorted, startIdx, endIdx],
  );
  const topSpacer = useWindowing ? startIdx * estimatedRowHeight : 0;
  const bottomSpacer = useWindowing ? Math.max(0, (sorted.length - endIdx) * estimatedRowHeight) : 0;

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(1);
  };

  if (rows.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div className="space-y-3">
      {/* Desktop / tablet table (>= 640px) */}
      <div
        className={cn(
          'hidden overflow-x-auto rounded-card border border-border bg-surface sm:block',
          useWindowing && 'max-h-[420px] overflow-y-auto',
        )}
        onScroll={
          useWindowing
            ? (e) => {
                setScrollTop(e.currentTarget.scrollTop);
              }
            : undefined
        }
      >
        <table className="w-full border-collapse text-start text-[13px]">
          <thead className={useWindowing ? 'sticky top-0 z-10' : undefined}>
            <tr className="border-b border-border bg-surface-subtle text-muted">
              {columns.map((col) => {
                const isSorted = sortKey === col.key;
                const ariaSort =
                  col.sortable && col.sortValue
                    ? isSorted
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                    : undefined;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={ariaSort}
                    className={cn('px-3.5 py-2.5 text-start font-medium', col.className)}
                  >
                    {col.sortable && col.sortValue ? (
                      <button
                        type="button"
                        onClick={() => {
                          toggleSort(col.key);
                        }}
                        className="inline-flex items-center gap-1 hover:text-text"
                      >
                        <span>{col.header}</span>
                        <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {topSpacer > 0 ? (
              <tr aria-hidden="true">
                <td colSpan={columns.length} style={{ height: topSpacer, padding: 0 }} />
              </tr>
            ) : null}
            {visibleRows.map((row) => (
              <MemoTableRow key={rowKey(row)} row={row} columns={columns} />
            ))}
            {bottomSpacer > 0 ? (
              <tr aria-hidden="true">
                <td colSpan={columns.length} style={{ height: bottomSpacer, padding: 0 }} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {/* Stacked cards (< 640px mobile) */}
      <div className="space-y-2.5 sm:hidden">
        {visibleRows.map((row) => (
          <MemoMobileCardRow key={rowKey(row)} row={row} columns={columns} />
        ))}
      </div>

      {totalPages > 1 ? (
        <div className="flex items-center justify-between text-[13px] text-muted">
          <span>
            Page {safePage} of {totalPages} ({rows.length} items)
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={safePage <= 1}
              onClick={() => {
                setPage((p) => Math.max(1, p - 1));
              }}
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={safePage >= totalPages}
              onClick={() => {
                setPage((p) => Math.min(totalPages, p + 1));
              }}
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Stepper
export interface StepperItem {
  id: string;
  label: string;
  description?: string;
}

export function Stepper({
  steps,
  currentIndex,
  className,
}: {
  steps: StepperItem[];
  currentIndex: number;
  className?: string;
}) {
  return (
    <ol aria-label="Progress" className={cn('flex flex-wrap items-center gap-3', className)}>
      {steps.map((step, idx) => {
        const done = idx < currentIndex;
        const active = idx === currentIndex;
        return (
          <li key={step.id} className="flex items-center gap-2">
            <span
              className={cn(
                'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold',
                done
                  ? 'bg-success text-white'
                  : active
                    ? 'bg-primary text-white'
                    : 'border border-border bg-surface text-muted',
              )}
              aria-current={active ? 'step' : undefined}
            >
              {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : idx + 1}
            </span>
            <div className="min-w-0">
              <p className={cn('text-[13px] font-medium', active ? 'text-text' : 'text-muted')}>
                {step.label}
              </p>
              {step.description ? (
                <p className="text-[11px] text-muted">{step.description}</p>
              ) : null}
            </div>
            {idx < steps.length - 1 ? (
              <span className="hidden h-px w-6 bg-border sm:inline-block" aria-hidden="true" />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

// Timeline
export interface TimelineItem {
  id: string;
  title: string;
  timestamp: string;
  description?: React.ReactNode;
  badge?: React.ReactNode;
}

const MemoTimelineEntry = React.memo(function TimelineEntry({ item }: { item: TimelineItem }) {
  return (
    <li className="relative">
      <span
        className="absolute -start-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-primary"
        aria-hidden="true"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[14px] font-medium text-text">{item.title}</p>
        <div className="flex items-center gap-2">
          {item.badge}
          <time className="text-[12px] text-muted">{item.timestamp}</time>
        </div>
      </div>
      {item.description ? (
        <div className="mt-1 text-[13px] text-muted">{item.description}</div>
      ) : null}
    </li>
  );
});

export function Timeline({ items, className }: { items: TimelineItem[]; className?: string }) {
  const [scrollTop, setScrollTop] = React.useState(0);
  const useWindowing = items.length > 40;
  const itemHeight = 76;
  const viewportHeight = 520;
  const overscan = 5;

  const startIdx = useWindowing
    ? Math.max(0, Math.floor(scrollTop / itemHeight) - overscan)
    : 0;
  const endIdx = useWindowing
    ? Math.min(items.length, Math.ceil((scrollTop + viewportHeight) / itemHeight) + overscan)
    : items.length;

  const visibleItems = React.useMemo(
    () => items.slice(startIdx, endIdx),
    [items, startIdx, endIdx],
  );
  const topSpacer = useWindowing ? startIdx * itemHeight : 0;
  const bottomSpacer = useWindowing ? Math.max(0, (items.length - endIdx) * itemHeight) : 0;

  const list = (
    <ol className={cn('relative ms-3 space-y-4 border-s border-border ps-5', className)}>
      {topSpacer > 0 ? <li aria-hidden="true" style={{ height: topSpacer }} /> : null}
      {visibleItems.map((item) => (
        <MemoTimelineEntry key={item.id} item={item} />
      ))}
      {bottomSpacer > 0 ? <li aria-hidden="true" style={{ height: bottomSpacer }} /> : null}
    </ol>
  );

  if (!useWindowing) return list;

  return (
    <div
      className="max-h-[520px] overflow-y-auto pe-1"
      onScroll={(e) => {
        setScrollTop(e.currentTarget.scrollTop);
      }}
    >
      {list}
    </div>
  );
}

// FileUpload
export function FileUpload({
  accept,
  maxBytes = 10 * 1024 * 1024,
  onFileSelected,
  file,
  label = 'Drop a file here or click to browse',
  helper = 'PDF, PNG, or JPEG up to 10 MB',
}: {
  accept?: string;
  maxBytes?: number;
  file?: File | null;
  onFileSelected: (file: File | null) => void;
  label?: string;
  helper?: string;
}) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const handleFile = (candidate: File | null) => {
    setError(null);
    if (!candidate) {
      onFileSelected(null);
      return;
    }
    if (candidate.size > maxBytes) {
      setError(`File exceeds ${String(Math.round(maxBytes / (1024 * 1024)))} MB limit`);
      return;
    }
    onFileSelected(candidate);
  };

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          handleFile(e.dataTransfer.files[0] ?? null);
        }}
        className="flex cursor-pointer flex-col items-center justify-center rounded-card border border-dashed border-border bg-surface-subtle/50 px-4 py-6 text-center transition-colors hover:border-primary hover:bg-primary-soft/30"
      >
        <FileUp className="mb-2 h-6 w-6 text-primary" aria-hidden="true" />
        <p className="text-[13px] font-medium text-text">{label}</p>
        <p className="mt-0.5 text-[12px] text-muted">{helper}</p>
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="sr-only"
          onChange={(e) => {
            handleFile(e.target.files?.[0] ?? null);
          }}
        />
      </div>
      {file ? (
        <div className="mt-2 flex items-center justify-between rounded-control border border-border bg-surface px-3 py-2 text-[13px]">
          <span className="truncate font-medium text-text">
            {file.name} ({(file.size / 1024).toFixed(1)} KB)
          </span>
          <button
            type="button"
            aria-label="Remove file"
            onClick={() => {
              handleFile(null);
            }}
            className="ms-2 rounded p-1 text-muted hover:bg-surface-subtle hover:text-text"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-[12px] text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// ChartCard
export function ChartCard({
  title,
  description,
  height = 240,
  children,
  className,
}: {
  title: string;
  description?: string;
  height?: number;
  children: React.ReactElement;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>
        <div style={{ width: '100%', height }}>
          <ResponsiveContainer width="100%" height="100%">
            {children}
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

