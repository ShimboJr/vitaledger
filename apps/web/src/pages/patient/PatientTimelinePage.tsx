import * as React from 'react';
import {
  AlertOctagon,
  FileText,
  FlaskConical,
  HeartPulse,
  Image as ImageIcon,
  Pill,
  Stethoscope,
  Syringe,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { mapApiError } from '@/api/client';
import { usePatientMe, usePatientRecords } from '@/api/patient.hooks';
import { ChainBadge, HashDisplay, type IntegrityBadgeState } from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  DatePicker,
  EmptyState,
  ErrorState,
  Input,
  Label,
  Select,
  Skeleton,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';

function getRecordIcon(recordType: string) {
  switch (recordType) {
    case 'VitalSigns':
      return HeartPulse;
    case 'AllergyIntolerance':
      return AlertOctagon;
    case 'MedicationRequest':
      return Pill;
    case 'DiagnosticReport':
    case 'Observation':
      return FlaskConical;
    case 'ImagingReport':
      return ImageIcon;
    case 'Immunization':
      return Syringe;
    case 'Condition':
      return Stethoscope;
    default:
      return FileText;
  }
}

export function PatientTimelinePage() {
  const meQuery = usePatientMe();
  const recordsQuery = usePatientRecords(meQuery.data?.id);

  const [typeFilter, setTypeFilter] = React.useState('ALL');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [facilityFilter, setFacilityFilter] = React.useState('');
  const [providerFilter, setProviderFilter] = React.useState('');
  const [visibleCount, setVisibleCount] = React.useState(12);
  const sentinelRef = React.useRef<HTMLDivElement | null>(null);

  const allItems = recordsQuery.data?.items ?? [];

  const filtered = React.useMemo(() => {
    return allItems.filter((item) => {
      if (typeFilter !== 'ALL' && item.recordType !== typeFilter) return false;
      if (dateFrom && new Date(item.createdAt) < new Date(dateFrom)) return false;
      if (dateTo && new Date(item.createdAt) > new Date(`${dateTo}T23:59:59Z`)) return false;
      if (
        facilityFilter.trim() &&
        !item.facilityId.toLowerCase().includes(facilityFilter.trim().toLowerCase())
      ) {
        return false;
      }
      if (
        providerFilter.trim() &&
        !(item.authorIdentityId ?? item.authorId)
          .toLowerCase()
          .includes(providerFilter.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [allItems, typeFilter, dateFrom, dateTo, facilityFilter, providerFilter]);

  const visibleItems = filtered.slice(0, visibleCount);
  const hasMore = visibleCount < filtered.length;

  React.useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) {
        setVisibleCount((c) => c + 12);
      }
    });
    obs.observe(el);
    return () => {
      obs.disconnect();
    };
  }, [hasMore]);

  if (meQuery.isLoading || recordsQuery.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (recordsQuery.isError) {
    return (
      <ErrorState
        title="Unable to load health timeline"
        description={mapApiError(recordsQuery.error).message}
        onRetry={() => {
          void recordsQuery.refetch();
        }}
      />
    );
  }

  const recordTypes = Array.from(new Set(allItems.map((i) => i.recordType))).sort();

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[24px] font-bold text-text">Health Timeline</h1>
        <p className="text-[13px] text-muted">
          Chronological, cryptographically anchored feed of every clinical event in your record.
        </p>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="grid gap-3 pt-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <Label htmlFor="tl-type">Record type</Label>
            <Select
              id="tl-type"
              value={typeFilter}
              onValueChange={setTypeFilter}
              options={[
                { value: 'ALL', label: 'All types' },
                ...recordTypes.map((rt) => ({ value: rt, label: rt })),
              ]}
            />
          </div>
          <div>
            <Label htmlFor="tl-from">From date</Label>
            <DatePicker
              id="tl-from"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
              }}
            />
          </div>
          <div>
            <Label htmlFor="tl-to">To date</Label>
            <DatePicker
              id="tl-to"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
              }}
            />
          </div>
          <div>
            <Label htmlFor="tl-fac">Facility ID</Label>
            <Input
              id="tl-fac"
              placeholder="Filter facility..."
              value={facilityFilter}
              onChange={(e) => {
                setFacilityFilter(e.target.value);
              }}
            />
          </div>
          <div>
            <Label htmlFor="tl-prov">Provider / Author ID</Label>
            <Input
              id="tl-prov"
              placeholder="Filter provider..."
              value={providerFilter}
              onChange={(e) => {
                setProviderFilter(e.target.value);
              }}
            />
          </div>
        </CardContent>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          title="No timeline entries match your filters"
          description="Try clearing your filters or check back after your next clinical visit."
        />
      ) : (
        <ol className="relative ms-3 space-y-3 border-s border-border ps-5">
          {visibleItems.map((item) => {
            const Icon = getRecordIcon(item.recordType);
            const badgeStatus: IntegrityBadgeState =
              item.anchorStatus === 'ANCHORED'
                ? 'VERIFIED'
                : item.anchorStatus === 'FAILED'
                  ? 'NOT_ANCHORED'
                  : 'PENDING';
            return (
              <li key={item.id} className="relative">
                <span className="absolute -start-[31px] top-3 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-surface text-primary">
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <Card className="transition-colors hover:border-primary/40">
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/portal/patient/records/${item.id}`}
                          className="text-[15px] font-semibold text-text hover:text-primary hover:underline"
                        >
                          {item.recordType}
                        </Link>
                        <Badge variant="chain">v{item.version}</Badge>
                        <ChainBadge status={badgeStatus} />
                      </div>
                      <p className="text-[12px] text-muted">
                        {formatLocalDate(item.createdAt, undefined, true)} &middot; Facility{' '}
                        <span className="font-mono">{item.facilityId.slice(0, 8)}</span>
                      </p>
                      <HashDisplay hash={item.contentHash} label="Hash" head={8} tail={6} />
                    </div>
                    <Button asChild variant="secondary" size="sm">
                      <Link to={`/portal/patient/records/${item.id}`}>View Details</Link>
                    </Button>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ol>
      )}

      {hasMore ? (
        <div ref={sentinelRef} className="flex justify-center pt-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setVisibleCount((c) => c + 12);
            }}
          >
            Load more ({filtered.length - visibleItems.length} remaining)
          </Button>
        </div>
      ) : null}
    </div>
  );
}

