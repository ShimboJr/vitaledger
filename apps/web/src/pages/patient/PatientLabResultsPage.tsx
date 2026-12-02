import * as React from 'react';
import { useQueries } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, FlaskConical, Printer } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  CartesianGrid,
  Line,
  LineChart,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiClient, mapApiError } from '@/api/client';
import {
  usePatientMe,
  usePatientRecords,
  type ClinicalRecordDetail,
} from '@/api/patient.hooks';
import { ChainBadge } from '@/components/blockchain';
import {
  Badge,
  Button,
  ChartCard,
  DataTable,
  EmptyState,
  ErrorState,
  Skeleton,
  type DataTableColumn,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { useActingProfileStore } from '@/stores/acting-profile.store';

interface ParsedLabRow {
  id: string;
  recordId: string;
  testName: string;
  loincCode: string;
  valueText: string;
  numericValue: number | null;
  unit: string;
  referenceRange: string;
  flag: 'CRITICAL' | 'ABNORMAL' | 'NORMAL';
  recordedAt: string;
  anchorStatus: ClinicalRecordDetail['anchorStatus'];
}

function getStr(obj: Record<string, unknown>, key: string, fallback = ''): string {
  const v = obj[key];
  return typeof v === 'string' ? v : fallback;
}

function formatScalar(val: unknown): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return JSON.stringify(val);
}

function parseLabRecords(records: ClinicalRecordDetail[]): ParsedLabRow[] {
  const rows: ParsedLabRow[] = [];

  for (const r of records) {
    const p = r.payload;
    const rawResults = Array.isArray(p['results']) ? p['results'] : null;

    if (rawResults && rawResults.length > 0) {
      rawResults.forEach((entry, idx) => {
        if (typeof entry !== 'object' || entry === null) return;
        const item = entry as Record<string, unknown>;
        const rawVal = item['value'];
        const num =
          typeof rawVal === 'number'
            ? rawVal
            : typeof rawVal === 'string' && !Number.isNaN(Number(rawVal))
              ? Number(rawVal)
              : null;
        const flagStr = getStr(item, 'flag', getStr(item, 'interpretation', 'NORMAL')).toUpperCase();
        const isCritical = Boolean(item['criticalFlag']) || flagStr.includes('CRIT');
        const isAbnormal =
          Boolean(item['abnormalFlag']) ||
          flagStr.includes('HIGH') ||
          flagStr.includes('LOW') ||
          flagStr.includes('ABNORMAL');

        rows.push({
          id: `${r.id}-${String(idx)}`,
          recordId: r.id,
          testName: getStr(item, 'testName', getStr(item, 'display', getStr(p, 'testName', 'Lab Test'))),
          loincCode: getStr(item, 'loincCode', getStr(p, 'loincCode', '—')),
          valueText:
            rawVal !== undefined && rawVal !== null
              ? `${formatScalar(rawVal)} ${getStr(item, 'unit', '')}`.trim()
              : '—',
          numericValue: num,
          unit: getStr(item, 'unit', ''),
          referenceRange: getStr(item, 'referenceRange', '—'),
          flag: isCritical ? 'CRITICAL' : isAbnormal ? 'ABNORMAL' : 'NORMAL',
          recordedAt: r.createdAt,
          anchorStatus: r.anchorStatus,
        });
      });
    } else {
      const rawVal = p['value'] ?? p['resultValue'];
      const num =
        typeof rawVal === 'number'
          ? rawVal
          : typeof rawVal === 'string' && !Number.isNaN(Number(rawVal))
            ? Number(rawVal)
            : null;
      const flagStr = getStr(p, 'flag', getStr(p, 'interpretation', 'NORMAL')).toUpperCase();
      const isCritical = Boolean(p['criticalFlag']) || flagStr.includes('CRIT');
      const isAbnormal =
        Boolean(p['abnormalFlag']) ||
        flagStr.includes('HIGH') ||
        flagStr.includes('LOW') ||
        flagStr.includes('ABNORMAL');

      rows.push({
        id: r.id,
        recordId: r.id,
        testName: getStr(p, 'testName', getStr(p, 'display', 'Laboratory Observation')),
        loincCode: getStr(p, 'loincCode', '—'),
        valueText:
          rawVal !== undefined && rawVal !== null
            ? `${formatScalar(rawVal)} ${getStr(p, 'unit', '')}`.trim()
            : getStr(p, 'conclusion', 'See report'),
        numericValue: num,
        unit: getStr(p, 'unit', ''),
        referenceRange: getStr(p, 'referenceRange', '—'),
        flag: isCritical ? 'CRITICAL' : isAbnormal ? 'ABNORMAL' : 'NORMAL',
        recordedAt: r.createdAt,
        anchorStatus: r.anchorStatus,
      });
    }
  }

  return rows;
}

export function PatientLabResultsPage() {
  const actingFor = useActingProfileStore((s) => s.actingFor);
  const meQuery = usePatientMe();
  const activePatientId = actingFor?.patientId ?? meQuery.data?.id;
  const recordsQuery = usePatientRecords(activePatientId);

  const labItems = React.useMemo(
    () =>
      (recordsQuery.data?.items ?? []).filter(
        (r) => r.recordType === 'DiagnosticReport' || r.recordType === 'Observation',
      ),
    [recordsQuery.data],
  );

  const detailQueries = useQueries({
    queries: labItems.map((item) => ({
      queryKey: ['records', 'detail', item.id],
      queryFn: async () => {
        const res = await apiClient.get<{ record: ClinicalRecordDetail }>(`/records/${item.id}`);
        return res.data.record;
      },
    })),
  });

  const details = detailQueries
    .map((q) => q.data)
    .filter((d): d is ClinicalRecordDetail => Boolean(d));
  const loadingDetails = detailQueries.some((q) => q.isLoading);

  const parsedRows = React.useMemo(() => parseLabRecords(details), [details]);
  const numericTestNames = React.useMemo(() => {
    const names = new Set<string>();
    for (const r of parsedRows) {
      if (r.numericValue !== null) names.add(r.testName);
    }
    return Array.from(names);
  }, [parsedRows]);

  const [selectedTest, setSelectedTest] = React.useState('');

  React.useEffect(() => {
    if (!selectedTest && numericTestNames.length > 0) {
      setSelectedTest(numericTestNames[0] ?? '');
    }
  }, [selectedTest, numericTestNames]);

  const trendData = React.useMemo(() => {
    if (!selectedTest) return [];
    return parsedRows
      .filter((r) => r.testName === selectedTest && r.numericValue !== null)
      .sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime())
      .map((r) => ({
        date: formatLocalDate(r.recordedAt),
        value: r.numericValue,
        unit: r.unit,
      }));
  }, [parsedRows, selectedTest]);

  const columns: Array<DataTableColumn<ParsedLabRow>> = [
    {
      key: 'test',
      header: 'Test & LOINC',
      sortable: true,
      sortValue: (r) => r.testName,
      render: (r) => (
        <div>
          <p className="font-medium text-text">{r.testName}</p>
          <p className="font-mono text-[11px] text-muted">{r.loincCode}</p>
        </div>
      ),
    },
    {
      key: 'value',
      header: 'Result',
      render: (r) => <span className="font-semibold text-text">{r.valueText}</span>,
    },
    {
      key: 'range',
      header: 'Reference Range',
      render: (r) => <span className="text-muted">{r.referenceRange}</span>,
    },
    {
      key: 'flag',
      header: 'Flag',
      sortable: true,
      sortValue: (r) => r.flag,
      render: (r) => (
        <Badge
          variant={
            r.flag === 'CRITICAL' ? 'danger' : r.flag === 'ABNORMAL' ? 'warning' : 'success'
          }
        >
          {r.flag === 'CRITICAL' ? <AlertTriangle className="h-3 w-3" aria-hidden="true" /> : null}
          <span>{r.flag}</span>
        </Badge>
      ),
    },
    {
      key: 'date',
      header: 'Date',
      sortable: true,
      sortValue: (r) => new Date(r.recordedAt).getTime(),
      render: (r) => <span className="text-muted">{formatLocalDate(r.recordedAt)}</span>,
    },
    {
      key: 'integrity',
      header: 'Integrity',
      render: (r) => (
        <div className="flex items-center gap-2">
          <ChainBadge status={r.anchorStatus === 'ANCHORED' ? 'VERIFIED' : 'PENDING'} />
          <Button asChild size="sm" variant="ghost">
            <Link to={`/portal/patient/records/${r.recordId}`} aria-label={`Inspect ${r.testName}`}>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      ),
    },
  ];

  if (meQuery.isLoading || recordsQuery.isLoading || loadingDetails) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (meQuery.isError || recordsQuery.isError) {
    return (
      <ErrorState
        title="Unable to load lab results"
        description={mapApiError(meQuery.error ?? recordsQuery.error).message}
        onRetry={() => {
          void recordsQuery.refetch();
        }}
      />
    );
  }

  return (
    <div className="print-lab-report space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Lab Results</h1>
          <p className="text-[13px] text-muted">
            LOINC-coded diagnostic observations with reference ranges, clinical flags, and longitudinal trends.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="print:hidden"
          onClick={() => {
            window.print();
          }}
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          <span>Print Results</span>
        </Button>
      </div>

      {/* Per-test Trend Chart */}
      {numericTestNames.length > 0 ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <FlaskConical className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="text-[13px] font-medium text-text">Trend test:</span>
            {numericTestNames.map((name) => (
              <Button
                key={name}
                size="sm"
                variant={selectedTest === name ? 'primary' : 'secondary'}
                onClick={() => {
                  setSelectedTest(name);
                }}
              >
                {name}
              </Button>
            ))}
          </div>

          <ChartCard
            title={`${selectedTest} Trend`}
            description="Numeric observation trend across your anchored lab reports"
            height={220}
          >
            <LineChart data={trendData}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <RechartsTooltip />
              <Line
                type="monotone"
                dataKey="value"
                stroke="var(--vl-primary)"
                strokeWidth={2}
                dot={{ r: 4 }}
              />
            </LineChart>
          </ChartCard>
        </div>
      ) : null}

      {parsedRows.length === 0 ? (
        <EmptyState
          title="No lab results recorded"
          description="Published laboratory results from verified scientists will appear here with reference ranges."
        />
      ) : (
        <DataTable
          rows={parsedRows}
          columns={columns}
          rowKey={(r) => r.id}
          emptyTitle="No lab results"
        />
      )}
    </div>
  );
}

