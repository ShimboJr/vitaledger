import * as React from 'react';
import {
  AlertOctagon,
  Download,
  ExternalLink,
  FileText,
  FlaskConical,
  FolderOpen,
  Image as ImageIcon,
  Pill,
  Search,
  Stethoscope,
  Syringe,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import {
  useDirectory,
  useMyDocuments,
  usePatientMe,
  usePatientRecords,
  type ClinicalRecordListItem,
  type PatientDocumentItem,
} from '@/api/patient.hooks';
import { ChainBadge, HashDisplay, TxLink } from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  DataTable,
  ErrorState,
  Input,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  type DataTableColumn,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { useActingProfileStore } from '@/stores/acting-profile.store';
import { toast } from '@/stores/toast.store';

interface RecordTabSpec {
  id: string;
  label: string;
  types: string[];
  Icon: React.ComponentType<{ className?: string }>;
}

const RECORD_TABS: RecordTabSpec[] = [
  {
    id: 'encounters',
    label: 'Encounters',
    types: ['Encounter', 'VitalSigns', 'Referral', 'DischargeSummary', 'MedicalCertificate'],
    Icon: Stethoscope,
  },
  {
    id: 'labs',
    label: 'Lab Results',
    types: ['DiagnosticReport', 'Observation'],
    Icon: FlaskConical,
  },
  {
    id: 'medications',
    label: 'Medications',
    types: ['MedicationRequest'],
    Icon: Pill,
  },
  {
    id: 'allergies',
    label: 'Allergies',
    types: ['AllergyIntolerance'],
    Icon: AlertOctagon,
  },
  {
    id: 'conditions',
    label: 'Conditions',
    types: ['Condition'],
    Icon: FileText,
  },
  {
    id: 'immunizations',
    label: 'Immunizations',
    types: ['Immunization'],
    Icon: Syringe,
  },
  {
    id: 'imaging',
    label: 'Imaging',
    types: ['ImagingReport'],
    Icon: ImageIcon,
  },
  {
    id: 'documents',
    label: 'Documents',
    types: [],
    Icon: FolderOpen,
  },
];

function mapAnchorStatus(status: ClinicalRecordListItem['anchorStatus']) {
  if (status === 'ANCHORED') return 'VERIFIED' as const;
  if (status === 'FAILED') return 'NOT_ANCHORED' as const;
  return 'PENDING' as const;
}

export function PatientRecordsPage() {
  const actingFor = useActingProfileStore((s) => s.actingFor);
  const meQuery = usePatientMe();
  const activePatientId = actingFor?.patientId ?? meQuery.data?.id;

  const recordsQuery = usePatientRecords(activePatientId);
  const docsQuery = useMyDocuments();
  const directoryQuery = useDirectory();

  const [tab, setTab] = React.useState('encounters');
  const [search, setSearch] = React.useState('');

  const facilityMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const f of directoryQuery.data?.facilities ?? []) {
      map.set(f.id, f.name);
    }
    return map;
  }, [directoryQuery.data]);

  const records = recordsQuery.data?.items ?? [];
  const documents = docsQuery.data ?? [];

  const handleDownloadDocument = async (doc: PatientDocumentItem) => {
    try {
      const res = await apiClient.get<Blob>(`/documents/${doc.id}/download`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      toast({
        title: 'Download failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    }
  };

  const recordColumns: Array<DataTableColumn<ClinicalRecordListItem>> = [
    {
      key: 'type',
      header: 'Record Type',
      sortable: true,
      sortValue: (r) => r.recordType,
      render: (r) => (
        <div className="flex items-center gap-2">
          <span className="font-medium text-text">{r.recordType}</span>
          <Badge variant="default">v{r.version}</Badge>
        </div>
      ),
    },
    {
      key: 'facility',
      header: 'Facility',
      sortable: true,
      sortValue: (r) => facilityMap.get(r.facilityId) ?? r.facilityId,
      render: (r) => (
        <span className="text-muted">{facilityMap.get(r.facilityId) ?? r.facilityId.slice(0, 8)}</span>
      ),
    },
    {
      key: 'date',
      header: 'Recorded',
      sortable: true,
      sortValue: (r) => new Date(r.createdAt).getTime(),
      render: (r) => <span className="text-muted">{formatLocalDate(r.createdAt)}</span>,
    },
    {
      key: 'integrity',
      header: 'Integrity',
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <ChainBadge status={mapAnchorStatus(r.anchorStatus)} />
          <TxLink txHash={r.txHash} />
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Details',
      render: (r) => (
        <Button asChild size="sm" variant="secondary">
          <Link to={`/portal/patient/records/${r.id}`}>
            <span>Inspect</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      ),
    },
  ];

  const docColumns: Array<DataTableColumn<PatientDocumentItem>> = [
    {
      key: 'name',
      header: 'Document',
      sortable: true,
      sortValue: (d) => d.fileName,
      render: (d) => (
        <div className="space-y-0.5">
          <p className="font-medium text-text">{d.fileName}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={d.patientSupplied ? 'warning' : 'primary'}>
              {d.patientSupplied ? 'Patient-Supplied' : 'Clinician Upload'}
            </Badge>
            <span className="text-[11px] text-muted">{(d.sizeBytes / 1024).toFixed(1)} KB</span>
          </div>
        </div>
      ),
    },
    {
      key: 'hash',
      header: 'SHA-256 Hash',
      render: (d) => <HashDisplay hash={d.contentHash} />,
    },
    {
      key: 'date',
      header: 'Uploaded',
      sortable: true,
      sortValue: (d) => new Date(d.createdAt).getTime(),
      render: (d) => <span className="text-muted">{formatLocalDate(d.createdAt)}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (d) => (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            void handleDownloadDocument(d);
          }}
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Download</span>
        </Button>
      ),
    },
  ];

  if (meQuery.isLoading || recordsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (meQuery.isError || recordsQuery.isError) {
    const err = meQuery.error ?? recordsQuery.error;
    return (
      <ErrorState
        title="Unable to load clinical records"
        description={mapApiError(err).message}
        onRetry={() => {
          void meQuery.refetch();
          void recordsQuery.refetch();
        }}
      />
    );
  }

  const normalizedSearch = search.trim().toLowerCase();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">My Health Records</h1>
          <p className="text-[13px] text-muted">
            Every clinical record is encrypted at rest and hash-anchored on VitaLedger.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
              placeholder="Filter by type, facility, hash..."
              aria-label="Filter clinical records"
              className="ps-8"
            />
          </div>
          <Button asChild variant="secondary" size="sm">
            <Link to="/portal/patient/documents">Upload Document</Link>
          </Button>
        </div>
      </div>

      {recordsQuery.data?.chainWarning ? (
        <Card className="border-warning/40 bg-warning-soft/40">
          <CardContent className="py-3 text-[13px] text-warning">
            {recordsQuery.data.chainWarning}
          </CardContent>
        </Card>
      ) : null}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex w-full flex-wrap justify-start gap-1 overflow-x-auto">
          {RECORD_TABS.map((t) => {
            const count =
              t.id === 'documents'
                ? documents.length
                : records.filter((r) => t.types.includes(r.recordType)).length;
            const { Icon } = t;
            return (
              <TabsTrigger key={t.id} value={t.id} className="gap-1.5">
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.label}</span>
                <Badge variant="default" className="ms-0.5 text-[10px]">
                  {count}
                </Badge>
              </TabsTrigger>
            );
          })}
        </TabsList>

        {RECORD_TABS.filter((t) => t.id !== 'documents').map((t) => {
          const filtered = records
            .filter((r) => t.types.includes(r.recordType))
            .filter((r) => {
              if (!normalizedSearch) return true;
              const fac = (facilityMap.get(r.facilityId) ?? r.facilityId).toLowerCase();
              return (
                r.recordType.toLowerCase().includes(normalizedSearch) ||
                fac.includes(normalizedSearch) ||
                r.contentHash.toLowerCase().includes(normalizedSearch) ||
                r.id.toLowerCase().includes(normalizedSearch)
              );
            });
          return (
            <TabsContent key={t.id} value={t.id}>
              <DataTable
                rows={filtered}
                columns={recordColumns}
                rowKey={(r) => r.id}
                emptyTitle={`No ${t.label.toLowerCase()} yet`}
                emptyDescription="Records created by your care team will appear here with blockchain verification proofs."
              />
            </TabsContent>
          );
        })}

        <TabsContent value="documents">
          {docsQuery.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : docsQuery.isError ? (
            <ErrorState
              title="Unable to load documents"
              description={mapApiError(docsQuery.error).message}
              onRetry={() => {
                void docsQuery.refetch();
              }}
            />
          ) : (
            <DataTable
              rows={documents.filter(
                (d) =>
                  !normalizedSearch ||
                  d.fileName.toLowerCase().includes(normalizedSearch) ||
                  d.contentHash.toLowerCase().includes(normalizedSearch),
              )}
              columns={docColumns}
              rowKey={(d) => d.id}
              emptyTitle="No documents uploaded"
              emptyDescription="Upload your own lab reports, referrals, or scans from the Documents page."
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

