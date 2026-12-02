import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, ShieldAlert, Upload } from 'lucide-react';
import { apiClient, mapApiError } from '@/api/client';
import {
  useMyDocuments,
  usePatientMe,
  type PatientDocumentItem,
} from '@/api/patient.hooks';
import { HashDisplay } from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  DataTable,
  Dialog,
  DialogContent,
  ErrorState,
  FileUpload,
  Skeleton,
  type DataTableColumn,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { useMfaModalStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

export function PatientDocumentsPage() {
  const qc = useQueryClient();
  const requestReauth = useMfaModalStore((s) => s.requestReauth);
  const meQuery = usePatientMe();
  const docsQuery = useMyDocuments();

  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [previewDoc, setPreviewDoc] = React.useState<{
    doc: PatientDocumentItem;
    url: string;
  } | null>(null);
  const [restrictTarget, setRestrictTarget] = React.useState<PatientDocumentItem | null>(null);

  React.useEffect(() => {
    return () => {
      if (previewDoc) URL.revokeObjectURL(previewDoc.url);
    };
  }, [previewDoc]);

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiClient.post<{ document: PatientDocumentItem }>(
        '/documents/patient-upload',
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' } },
      );
      return res.data.document;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['documents'] });
      setSelectedFile(null);
      toast({
        title: 'Document uploaded & encrypted',
        description: 'SHA-256 content hash recorded and labelled as Patient-Supplied.',
        variant: 'success',
      });
    },
    onError: (err: unknown) => {
      toast({ title: 'Upload failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const restrictMutation = useMutation({
    mutationFn: async (doc: PatientDocumentItem) => {
      const ok = await requestReauth('Verify MFA to submit a document restriction/deletion request.');
      if (!ok) return false;
      if (!meQuery.data) throw new Error('Patient profile unavailable');
      await apiClient.post('/erasure-requests', {
        patientId: meQuery.data.id,
        requestType: 'RESTRICT',
        reason: `Patient requested restriction/removal of document "${doc.fileName}" (${doc.id}).`,
      });
      return true;
    },
    onSuccess: (submitted) => {
      if (submitted) {
        void qc.invalidateQueries({ queryKey: ['erasure-requests'] });
        toast({
          title: 'Restriction request submitted',
          description: 'Logged for compliance review under NDPR retention rules.',
          variant: 'success',
        });
      }
      setRestrictTarget(null);
    },
    onError: (err: unknown) => {
      toast({
        title: 'Request failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const handlePreview = async (doc: PatientDocumentItem) => {
    try {
      const res = await apiClient.get<Blob>(`/documents/${doc.id}/preview`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      if (previewDoc) URL.revokeObjectURL(previewDoc.url);
      setPreviewDoc({ doc, url });
    } catch (err: unknown) {
      toast({ title: 'Preview failed', description: mapApiError(err).message, variant: 'danger' });
    }
  };

  const handleDownload = async (doc: PatientDocumentItem) => {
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
      toast({ title: 'Download failed', description: mapApiError(err).message, variant: 'danger' });
    }
  };

  const columns: Array<DataTableColumn<PatientDocumentItem>> = [
    {
      key: 'fileName',
      header: 'File',
      sortable: true,
      sortValue: (d) => d.fileName,
      render: (d) => (
        <div className="space-y-1">
          <p className="font-medium text-text">{d.fileName}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={d.patientSupplied ? 'warning' : 'primary'}>
              {d.patientSupplied ? 'Patient-Supplied' : 'Clinician Upload'}
            </Badge>
            <span className="text-[11px] text-muted">
              {d.mimeType} · {(d.sizeBytes / 1024).toFixed(1)} KB
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'hash',
      header: 'Content Hash',
      render: (d) => <HashDisplay hash={d.contentHash} />,
    },
    {
      key: 'createdAt',
      header: 'Uploaded',
      sortable: true,
      sortValue: (d) => new Date(d.createdAt).getTime(),
      render: (d) => <span className="text-muted">{formatLocalDate(d.createdAt)}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (d) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void handlePreview(d);
            }}
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Preview</span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void handleDownload(d);
            }}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setRestrictTarget(d);
            }}
          >
            <ShieldAlert className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
            <span>Restrict</span>
          </Button>
        </div>
      ),
    },
  ];

  if (docsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (docsQuery.isError) {
    return (
      <ErrorState
        title="Unable to load documents"
        description={mapApiError(docsQuery.error).message}
        onRetry={() => {
          void docsQuery.refetch();
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">Documents</h1>
        <p className="text-[13px] text-muted">
          Upload personal scans, external lab PDFs, or referral letters. Patient uploads are encrypted, SHA-256 hashed, and clearly tagged as Patient-Supplied.
        </p>
      </div>

      {/* Upload Card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-[15px]">
            <Upload className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Upload Your Document</span>
          </CardTitle>
          <CardDescription>
            Accepted formats: PDF, PNG, JPEG (validated by magic bytes, up to 10 MB).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <FileUpload
            accept="application/pdf,image/png,image/jpeg"
            file={selectedFile}
            onFileSelected={setSelectedFile}
          />
          <div className="flex justify-end">
            <Button
              disabled={!selectedFile}
              loading={uploadMutation.isPending}
              onClick={() => {
                if (selectedFile) uploadMutation.mutate(selectedFile);
              }}
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>Encrypt &amp; Upload</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      <DataTable
        rows={docsQuery.data ?? []}
        columns={columns}
        rowKey={(d) => d.id}
        emptyTitle="No documents yet"
        emptyDescription="Uploaded files and clinician-attached scans appear here."
      />

      {/* Preview Dialog */}
      <Dialog
        open={Boolean(previewDoc)}
        onOpenChange={(open) => {
          if (!open && previewDoc) {
            URL.revokeObjectURL(previewDoc.url);
            setPreviewDoc(null);
          }
        }}
      >
        <DialogContent
          className="max-h-[90vh] max-w-3xl overflow-y-auto"
          title={previewDoc?.doc.fileName ?? 'Document Preview'}
          description={previewDoc ? `SHA-256: ${previewDoc.doc.contentHash}` : undefined}
        >
          {previewDoc ? (
            previewDoc.doc.mimeType.startsWith('image/') ? (
              <img
                src={previewDoc.url}
                alt={previewDoc.doc.fileName}
                className="max-h-[65vh] w-full rounded-control object-contain"
              />
            ) : (
              <iframe
                src={previewDoc.url}
                title={previewDoc.doc.fileName}
                className="h-[65vh] w-full rounded-control border border-border"
              />
            )
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Restriction / Deletion Request Confirm */}
      <ConfirmDialog
        open={Boolean(restrictTarget)}
        onOpenChange={(open) => {
          if (!open) setRestrictTarget(null);
        }}
        title="Request Document Restriction / Deletion?"
        description={
          restrictTarget
            ? `Clinical audit integrity requires submitting a formal NDPR restriction request for "${restrictTarget.fileName}". You will verify MFA before submission.`
            : ''
        }
        confirmLabel="Submit Restriction Request"
        destructive
        loading={restrictMutation.isPending}
        onConfirm={async () => {
          if (restrictTarget) {
            await restrictMutation.mutateAsync(restrictTarget);
          }
        }}
      />
    </div>
  );
}

