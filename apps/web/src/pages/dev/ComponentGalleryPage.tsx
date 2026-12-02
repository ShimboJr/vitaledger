import * as React from 'react';
import { ConsentScope } from '@vitaledger/shared';
import { Activity, ShieldCheck, Users, Wallet } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Tooltip as RechartsTooltip, XAxis, YAxis } from 'recharts';
import {
  AccessBanner,
  AddressDisplay,
  ChainBadge,
  ConsentChip,
  HashDisplay,
  IntegrityStatus,
  ScopePicker,
  TxLink,
  TxProgress,
  VersionHistory,
  WalletChip,
  type TxProgressState,
} from '@/components/blockchain';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ChartCard,
  Checkbox,
  Combobox,
  ConfirmDialog,
  DataTable,
  DatePicker,
  Dialog,
  DialogContent,
  DialogTrigger,
  Drawer,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  FileUpload,
  Input,
  Label,
  Select,
  Skeleton,
  StatTile,
  Stepper,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Timeline,
  Tooltip,
} from '@/components/ui';
import { toast } from '@/stores/toast.store';

const SAMPLE_CHART = [
  { day: 'Mon', visits: 18 },
  { day: 'Tue', visits: 24 },
  { day: 'Wed', visits: 31 },
  { day: 'Thu', visits: 22 },
  { day: 'Fri', visits: 29 },
];

const SAMPLE_TABLE_ROWS = [
  { id: '1', type: 'Encounter', version: 2, status: 'VERIFIED' as const, date: '2026-11-28' },
  { id: '2', type: 'DiagnosticReport', version: 1, status: 'PENDING' as const, date: '2026-11-29' },
  { id: '3', type: 'MedicationRequest', version: 1, status: 'VERIFIED' as const, date: '2026-11-30' },
  { id: '4', type: 'ImagingReport', version: 1, status: 'TAMPERED' as const, date: '2026-12-01' },
];

const SAMPLE_HASH = '0x8b4c9e12a3d45f67890123456789abcdef0123456789abcdef0123456789abcd';
const SAMPLE_TX = '0x5a7f3e21b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2';
const SAMPLE_ADDR_1 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SAMPLE_ADDR_2 = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

export function ComponentGalleryPage() {
  const [selectVal, setSelectVal] = React.useState('MDCN');
  const [comboVal, setComboVal] = React.useState('B50.9');
  const [checked, setChecked] = React.useState(true);
  const [switched, setSwitched] = React.useState(true);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [scopeMask, setScopeMask] = React.useState<number>(
    ConsentScope.DEMOGRAPHICS | ConsentScope.DIAGNOSES | ConsentScope.MEDICATIONS,
  );
  const [txState, setTxState] = React.useState<TxProgressState>('SUBMITTED');
  const [file, setFile] = React.useState<File | null>(null);

  const futureDate = React.useMemo(() => new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(), []);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-5">
      <div className="space-y-1">
        <Badge variant="chain">Design System Gallery</Badge>
        <h1 className="text-[24px] font-bold text-text">VitaLedger Component Gallery</h1>
        <p className="text-[14px] text-muted">
          Interactive showcase of every UI primitive and blockchain component in light/dark mode and
          responsive mobile/desktop viewports.
        </p>
      </div>

      {/* Blockchain Components */}
      <section className="space-y-4">
        <h2 className="text-[20px] font-semibold text-text">Blockchain &amp; Identity Components</h2>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>ChainBadge, HashDisplay, AddressDisplay &amp; TxLink</CardTitle>
              <CardDescription>All four integrity states &amp; monospace copyable primitives</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <ChainBadge status="VERIFIED" />
                <ChainBadge status="PENDING" />
                <ChainBadge status="TAMPERED" />
                <ChainBadge status="NOT_ANCHORED" />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <HashDisplay hash={SAMPLE_HASH} label="Hash" />
                <AddressDisplay address={SAMPLE_ADDR_1} />
                <TxLink txHash={SAMPLE_TX} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>WalletChip Variants (Identity-Centric Multi-Wallet)</CardTitle>
              <CardDescription>Managed (teal), External (indigo), Primary star &amp; status</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              <WalletChip
                address={SAMPLE_ADDR_1}
                type="SYSTEM_MANAGED"
                status="ACTIVE"
                isPrimary
                label="Primary Managed"
              />
              <WalletChip
                address={SAMPLE_ADDR_2}
                type="EXTERNAL"
                status="ACTIVE"
                label="MetaMask Hardware"
              />
              <WalletChip address={SAMPLE_ADDR_2} type="EXTERNAL" status="PENDING" label="Awaiting link" />
              <WalletChip address={SAMPLE_ADDR_2} type="EXTERNAL" status="REVOKED" label="Unlinked" />
            </CardContent>
          </Card>
        </div>

        {/* TxProgress Interactive */}
        <Card>
          <CardHeader>
            <CardTitle>TxProgress Tracker</CardTitle>
            <CardDescription>Cycle through Pending, Submitted, Confirmed, and Failed states</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {(['PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED'] as const).map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={txState === s ? 'primary' : 'secondary'}
                  onClick={() => {
                    setTxState(s);
                  }}
                >
                  {s}
                </Button>
              ))}
            </div>
            <TxProgress
              status={txState}
              txHash={txState === 'PENDING' ? null : SAMPLE_TX}
              error={txState === 'FAILED' ? 'Transaction reverted: contract paused' : null}
              label="GrantConsentWithSig"
            />
          </CardContent>
        </Card>

        {/* ConsentChip, ScopePicker, AccessBanner */}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>ScopePicker &amp; ConsentChip</CardTitle>
              <CardDescription>Bitmask mask = {scopeMask} (SENSITIVE flagged amber)</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <ConsentChip scopeMask={scopeMask} expiresAt={futureDate} />
              <ScopePicker value={scopeMask} onChange={setScopeMask} />
            </CardContent>
          </Card>

          <div className="space-y-4">
            <AccessBanner mode="CONSENT" consentId="c892af11-9910" expiresAt={futureDate} />
            <AccessBanner
              mode="BREAK_GLASS"
              expiresAt={futureDate}
              justification="Unconscious trauma patient in Emergency Department"
            />
            <IntegrityStatus
              status="VERIFIED"
              storedHash={SAMPLE_HASH}
              recomputedHash={SAMPLE_HASH}
              onChainMatch
              txHash={SAMPLE_TX}
            />
          </div>
        </div>

        {/* VersionHistory */}
        <Card>
          <CardHeader>
            <CardTitle>VersionHistory</CardTitle>
            <CardDescription>Hash-chained versions with authorIdentityId and signerAddress</CardDescription>
          </CardHeader>
          <CardContent>
            <VersionHistory
              versions={[
                {
                  id: 'v1',
                  version: 1,
                  contentHash: SAMPLE_HASH,
                  prevHash: '0x0000000000000000000000000000000000000000000000000000000000000000',
                  txHash: SAMPLE_TX,
                  anchorStatus: 'VERIFIED',
                  authorIdentityId: SAMPLE_HASH,
                  signerAddress: SAMPLE_ADDR_1,
                  createdAt: new Date(Date.now() - 3600_000).toISOString(),
                },
                {
                  id: 'v2',
                  version: 2,
                  contentHash: '0x2d4e6f8a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e',
                  prevHash: SAMPLE_HASH,
                  txHash: SAMPLE_TX,
                  anchorStatus: 'VERIFIED',
                  amendReason: 'Added malaria RDT result and hydration advice',
                  authorIdentityId: SAMPLE_HASH,
                  signerAddress: SAMPLE_ADDR_1,
                  createdAt: new Date().toISOString(),
                },
              ]}
            />
          </CardContent>
        </Card>
      </section>

      {/* Core UI Controls */}
      <section className="space-y-4">
        <h2 className="text-[20px] font-semibold text-text">Core Design System Controls</h2>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Anchored Records" value="1,284" trend={{ value: '+12% this week', positive: true }} icon={<ShieldCheck className="h-4 w-4" />} />
          <StatTile label="Active Consents" value="48" helper="Across 3 facilities" icon={<Users className="h-4 w-4" />} />
          <StatTile label="Linked Wallets" value="2 / 5" helper="Managed + External" icon={<Wallet className="h-4 w-4" />} />
          <StatTile label="Audit Batches" value="96" helper="Merkle verified" icon={<Activity className="h-4 w-4" />} />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Buttons, Badges, Avatars &amp; Interactive Overlays</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm">Primary sm</Button>
              <Button>Primary md</Button>
              <Button size="lg">Primary lg</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="outline">Outline</Button>
              <Button variant="chain">Chain Action</Button>
              <Button variant="danger">Danger</Button>
              <Button variant="ghost">Ghost</Button>
              <Button loading>Saving</Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge>Default</Badge>
              <Badge variant="primary">Primary</Badge>
              <Badge variant="chain">Chain</Badge>
              <Badge variant="success">Success</Badge>
              <Badge variant="warning">Warning</Badge>
              <Badge variant="danger">Danger</Badge>
              <Badge variant="info">Info</Badge>
              <Avatar name="Adaeze Okonkwo" size="sm" />
              <Avatar name="Chinedu Eze" size="md" />
              <Avatar name="Fatima Bello" size="lg" />
            </div>

            <div className="flex flex-wrap gap-2">
              <Tooltip content="Compact WCAG-compliant Radix tooltip">
                <Button variant="secondary" size="sm">
                  Hover Tooltip
                </Button>
              </Tooltip>

              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="secondary" size="sm">
                    Open Dialog
                  </Button>
                </DialogTrigger>
                <DialogContent title="Sample Dialog" description="Accessible focus-trapped modal">
                  <p className="text-[13px] text-muted">
                    Use Dialog for focused workflows such as MFA verification or consent confirmation.
                  </p>
                </DialogContent>
              </Dialog>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDrawerOpen(true);
                }}
              >
                Open Drawer
              </Button>
              <Drawer open={drawerOpen} onOpenChange={setDrawerOpen} side="end" title="Details Drawer">
                <p className="text-[13px] text-muted">Slide-over drawer for record details and filters.</p>
              </Drawer>

              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  setConfirmOpen(true);
                }}
              >
                Type-to-Confirm Dialog
              </Button>
              <ConfirmDialog
                open={confirmOpen}
                onOpenChange={setConfirmOpen}
                title="Crypto-Shred Patient Key?"
                description="Destroying the DEK permanently renders encrypted clinical data unrecoverable."
                confirmLabel="Shred Key"
                destructive
                confirmPhrase="SHRED"
                onConfirm={() => {
                  setConfirmOpen(false);
                  toast({ title: 'Confirmed', description: 'Type-to-confirm action completed.', variant: 'warning' });
                }}
              />

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" size="sm">
                    Dropdown Menu
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem
                    onSelect={() => {
                      toast({ title: 'Action triggered', variant: 'success' });
                    }}
                  >
                    Trigger Success Toast
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      toast({ title: 'Tamper alert test', variant: 'danger' });
                    }}
                  >
                    Trigger Danger Toast
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </CardContent>
        </Card>

        {/* Form Controls */}
        <Card>
          <CardHeader>
            <CardTitle>Form Controls</CardTitle>
            <CardDescription>Input (38px), DatePicker, Select, Combobox, Textarea, Checkbox, Switch, FileUpload</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div>
              <Label htmlFor="gal-input" required>
                Text Input
              </Label>
              <Input id="gal-input" placeholder="Enter synthetic Health ID..." />
            </div>
            <div>
              <Label htmlFor="gal-date">DatePicker</Label>
              <DatePicker id="gal-date" defaultValue="2026-12-01" />
            </div>
            <div>
              <Label htmlFor="gal-select">Select Regulator</Label>
              <Select
                id="gal-select"
                value={selectVal}
                onValueChange={setSelectVal}
                options={[
                  { value: 'MDCN', label: 'MDCN (Doctors)' },
                  { value: 'NMCN', label: 'NMCN (Nurses)' },
                  { value: 'PCN', label: 'PCN (Pharmacists)' },
                  { value: 'MLSCN', label: 'MLSCN (Lab Scientists)' },
                ]}
              />
            </div>
            <div>
              <Label>Searchable Combobox (ICD-10)</Label>
              <Combobox
                value={comboVal}
                onValueChange={setComboVal}
                options={[
                  { value: 'B50.9', label: 'B50.9 — Plasmodium falciparum malaria', description: 'Malaria' },
                  { value: 'I10', label: 'I10 — Essential hypertension', description: 'Hypertension' },
                  { value: 'E11.9', label: 'E11.9 — Type 2 diabetes mellitus', description: 'Diabetes' },
                  { value: 'B20', label: 'B20 — HIV disease (SENSITIVE)', description: 'HIV' },
                ]}
              />
            </div>
            <div>
              <Label htmlFor="gal-textarea">Clinical Assessment (Textarea)</Label>
              <Textarea id="gal-textarea" placeholder="Enter SOAP assessment..." />
            </div>
            <div className="space-y-3">
              <Checkbox
                checked={checked}
                onCheckedChange={(v) => {
                  setChecked(v === true);
                }}
                label="Require MFA step-up before signing"
              />
              <div>
                <Switch
                  checked={switched}
                  onCheckedChange={setSwitched}
                  label="Enable Emergency QR profile"
                />
              </div>
              <FileUpload file={file} onFileSelected={setFile} />
            </div>
          </CardContent>
        </Card>

        {/* DataTable, Tabs, Stepper, Timeline, ChartCard, Skeleton, Empty & Error states */}
        <Card>
          <CardHeader>
            <CardTitle>Responsive DataTable (Sortable &amp; Paginated &rarr; Cards on Mobile)</CardTitle>
          </CardHeader>
          <CardContent>
            <DataTable
              rows={SAMPLE_TABLE_ROWS}
              rowKey={(r) => r.id}
              pageSize={3}
              columns={[
                { key: 'type', header: 'Record Type', sortable: true, sortValue: (r) => r.type, render: (r) => r.type },
                { key: 'version', header: 'Version', sortable: true, sortValue: (r) => r.version, render: (r) => <Badge variant="chain">v{r.version}</Badge> },
                { key: 'status', header: 'Integrity', render: (r) => <ChainBadge status={r.status} /> },
                { key: 'date', header: 'Date', sortable: true, sortValue: (r) => r.date, render: (r) => r.date },
              ]}
            />
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <ChartCard title="Daily Clinic Visits (ChartCard)" description="k >= 5 anonymized analytics series">
            <BarChart data={SAMPLE_CHART}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
              <XAxis dataKey="day" stroke="var(--vl-muted)" fontSize={12} />
              <YAxis stroke="var(--vl-muted)" fontSize={12} />
              <RechartsTooltip />
              <Bar dataKey="visits" fill="var(--vl-primary)" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ChartCard>

          <Card>
            <CardHeader>
              <CardTitle>Stepper, Timeline &amp; Tabs</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Stepper
                currentIndex={1}
                steps={[
                  { id: '1', label: 'Draft' },
                  { id: '2', label: 'Signed' },
                  { id: '3', label: 'Anchored' },
                ]}
              />
              <Tabs defaultValue="timeline">
                <TabsList>
                  <TabsTrigger value="timeline">Timeline</TabsTrigger>
                  <TabsTrigger value="states">States</TabsTrigger>
                </TabsList>
                <TabsContent value="timeline">
                  <Timeline
                    items={[
                      {
                        id: 't1',
                        title: 'Encounter Signed',
                        timestamp: '10:14 UTC',
                        badge: <ChainBadge status="VERIFIED" />,
                        description: 'Signed with primary managed wallet and anchored on-chain.',
                      },
                      {
                        id: 't2',
                        title: 'Consent Granted',
                        timestamp: '09:50 UTC',
                        description: 'Facility treatment consent valid for 7 days.',
                      },
                    ]}
                  />
                </TabsContent>
                <TabsContent value="states" className="space-y-3">
                  <Skeleton className="h-8 w-full" />
                  <EmptyState title="No pending requests" description="Consent requests will appear here." />
                  <ErrorState description="Example recoverable API error banner." onRetry={() => undefined} />
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  );
}

