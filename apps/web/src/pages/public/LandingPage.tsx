import * as React from 'react';
import {
  ArrowRight,
  ChevronDown,
  FileCheck2,
  KeyRound,
  Lock,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ChainBadge, HashDisplay } from '@/components/blockchain';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@/components/ui';
import { cn } from '@/lib/utils';

const FAQS = [
  {
    q: 'Is my medical data stored on the blockchain?',
    a: 'No. Zero PHI or PII is ever written on-chain. All clinical content is AES-256-GCM envelope-encrypted off-chain in PostgreSQL and encrypted storage. Only salted cryptographic hashes, pseudonymous identity IDs, consent state, and audit Merkle roots are anchored on-chain.',
  },
  {
    q: 'Do I need MetaMask or cryptocurrency to use VitaLedger?',
    a: 'No. Every patient and clinician receives an automatic System-Managed signing wallet at registration and gasless transactions via the VitaLedger relayer. Multi-wallet external support is built in behind a feature flag for future opt-in use.',
  },
  {
    q: 'Can hospital administrators or auditors read my clinical notes?',
    a: 'No. VitaLedger enforces strict technical separation of duties: FACILITY_ADMIN, AUDITOR, and SUPER_ADMIN accounts are blocked at the API policy layer from ever reading clinical content.',
  },
  {
    q: 'What happens in a life-threatening emergency when I cannot grant consent?',
    a: 'Verified doctors and nurses can invoke a 24-hour Break-Glass emergency override after MFA re-authentication and entering a mandatory clinical justification. You are notified immediately and the event is flagged for mandatory auditor review.',
  },
];

export function LandingPage() {
  const { t } = useTranslation();
  const [openFaq, setOpenFaq] = React.useState<number | null>(0);

  return (
    <div className="space-y-16 pb-16">
      {/* Hero */}
      <section className="border-b border-border bg-surface py-12 sm:py-16">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7">
            <Badge variant="chain">{t('landing.badge')}</Badge>
            <h1 className="text-[28px] font-bold leading-tight tracking-tight text-text sm:text-[36px]">
              {t('landing.heroTitle')}
            </h1>
            <p className="max-w-2xl text-[16px] leading-relaxed text-muted">
              {t('landing.heroSubtitle')}
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Button asChild size="lg">
                <Link to="/register">
                  {t('landing.ctaPrimary')}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button asChild variant="secondary" size="lg">
                <Link to="/verify">{t('landing.ctaSecondary')}</Link>
              </Button>
            </div>
            <p className="text-[12px] text-muted">{t('disclaimer')}</p>
          </div>

          <div className="lg:col-span-5">
            <Card className="border-primary/25 bg-gradient-to-br from-primary-soft/50 via-surface to-chain-soft/50 p-5">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                <div>
                  <p className="text-[12px] font-medium uppercase tracking-wide text-muted">
                    Tamper-Evident Clinical Anchor
                  </p>
                  <p className="font-mono text-[14px] font-semibold text-text">VL-48291034-7</p>
                </div>
                <ChainBadge status="VERIFIED" />
              </div>
              <div className="mt-4 space-y-3 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">Encryption</span>
                  <Badge variant="primary">AES-256-GCM Envelope</Badge>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">On-Chain PHI</span>
                  <Badge variant="success">0 Bytes (Hashes Only)</Badge>
                </div>
                <div className="space-y-1 pt-1">
                  <p className="text-[12px] text-muted">Anchored Content Hash (salted keccak256)</p>
                  <HashDisplay hash="0x7c8e51b0f4a21d9e3c6b2a10d5e8f12c9a3b4d5e6f7a8b9c0d1e2f3a4b5c6d7e" />
                </div>
              </div>
            </Card>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="mx-auto max-w-6xl px-4">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-[24px] font-bold text-text">{t('landing.howTitle')}</h2>
            <p className="mt-1 text-[14px] text-muted">
              Three cryptographic guarantees working together on every clinical interaction.
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link to="/how-it-works">
              Interactive Hash-Chain Demo
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {[
            {
              icon: Lock,
              title: '1. Envelope-Encrypted Off-Chain',
              body: 'Every patient gets a unique Data Encryption Key (DEK) wrapped by a versioned KEK. Clinical notes, lab reports, and imaging files are encrypted before storage.',
            },
            {
              icon: KeyRound,
              title: '2. Consent-First Access Control',
              body: 'Patients grant time-bound, scope-limited consent bitmasks to clinicians or facilities, verified on-chain by ConsentManager before any record is decrypted.',
            },
            {
              icon: FileCheck2,
              title: '3. Immutable Hash & Audit Trail',
              body: 'Every clinical version chains to prevHash on RecordRegistry, and every read/write/export is logged and periodically anchored in an AccessAudit Merkle tree.',
            },
          ].map((step) => {
            const Icon = step.icon;
            return (
              <Card key={step.title}>
                <CardHeader>
                  <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-control bg-primary-soft text-primary">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <CardTitle>{step.title}</CardTitle>
                </CardHeader>
                <CardContent className="text-[14px] text-muted">{step.body}</CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Security & Compliance */}
      <section className="mx-auto max-w-6xl px-4">
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-6">
            <h2 className="text-[20px] font-bold text-text">{t('landing.securityTitle')}</h2>
            <ul className="mt-4 space-y-3 text-[14px] text-muted">
              <li className="flex items-start gap-2.5">
                <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  <strong className="text-text">Identity-Centric Multi-Wallet:</strong> Records and
                  consents attach to a pseudonymous bytes32 identityId, surviving wallet rotation
                  and 48-hour timelocked recovery.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Users className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  <strong className="text-text">Separation of Duties:</strong> Facility Admins,
                  Auditors, and Super Admins are technically unable to read decrypted clinical data.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  <strong className="text-text">Right to Erasure via Crypto-Shredding:</strong>{' '}
                  Destroying the wrapped patient DEK renders off-chain ciphertext permanently
                  unrecoverable while preserving on-chain audit integrity.
                </span>
              </li>
            </ul>
          </Card>

          <Card className="p-6">
            <h2 className="text-[20px] font-bold text-text">{t('landing.complianceTitle')}</h2>
            <p className="mt-2 text-[14px] text-muted">
              Engineered around Nigerian and international health-data privacy & interoperability
              standards:
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {[
                'NDPR Privacy-by-Design',
                'HL7 FHIR R4 Read/Export/Import',
                'ICD-10 & LOINC Coded',
                'WCAG 2.2 AA Accessible',
                'EIP-712 Typed Consent',
                'OpenZeppelin v5 AccessControl',
                'k >= 5 Anonymous Analytics',
              ].map((badge) => (
                <Badge key={badge} variant="chain" className="px-3 py-1 text-[12px]">
                  {badge}
                </Badge>
              ))}
            </div>
          </Card>
        </div>
      </section>

      {/* FAQ */}
      <section className="mx-auto max-w-4xl px-4">
        <h2 className="mb-5 text-[24px] font-bold text-text">{t('landing.faqTitle')}</h2>
        <div className="space-y-2.5">
          {FAQS.map((item, idx) => {
            const expanded = openFaq === idx;
            return (
              <Card key={item.q} className="overflow-hidden">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => {
                    setOpenFaq(expanded ? null : idx);
                  }}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-start text-[15px] font-semibold text-text hover:bg-surface-subtle/60"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 shrink-0 text-muted transition-transform',
                      expanded && 'rotate-180',
                    )}
                    aria-hidden="true"
                  />
                </button>
                {expanded ? (
                  <div className="border-t border-border px-4 py-3 text-[14px] text-muted">
                    {item.a}
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}

