import * as React from 'react';
import { hashRecord } from '@vitaledger/shared';
import { ArrowDown, ArrowRight, RotateCcw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ChainBadge, HashDisplay } from '@/components/blockchain';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui';
import { cn } from '@/lib/utils';

const ZERO_HASH = '0x0000000000000000000000000000000000000000000000000000000000000000';

const BASE_VERSIONS = [
  {
    version: 1,
    label: 'v1 — Initial Encounter',
    salt: '9f4a21c8e3b701d5a6f9c2e8b1d47302',
    payload: {
      diagnosis: 'Plasmodium falciparum malaria (B50.9)',
      plan: 'Artemether/Lumefantrine 20/120mg BD x 3 days',
    },
  },
  {
    version: 2,
    label: 'v2 — Clinician Addendum',
    salt: '4b8d12e9a7c305f1e2b8d4c6a9f10384',
    payload: {
      diagnosis: 'Plasmodium falciparum malaria (B50.9)',
      plan: 'Artemether/Lumefantrine + Paracetamol 500mg TDS + hydration',
    },
  },
  {
    version: 3,
    label: 'v3 — Follow-up Resolution',
    salt: '7e2c94f1b5a803d6c1e4f8b2a7d95016',
    payload: {
      diagnosis: 'Malaria — Resolved',
      plan: 'Afebrile; repeat malaria RDT negative; discharged',
    },
  },
];

export function HowBlockchainProtectsPage() {
  const [tamperedV2, setTamperedV2] = React.useState(false);

  // Authentic on-chain anchored hashes (computed once from original payloads)
  const anchoredChain = React.useMemo(() => {
    let prev = ZERO_HASH;
    return BASE_VERSIONS.map((v) => {
      const anchoredHash = hashRecord({ ...v.payload, prevHash: prev }, v.salt);
      const entry = { ...v, prevHash: prev, anchoredHash };
      prev = anchoredHash;
      return entry;
    });
  }, []);

  // Recomputed off-chain hashes (mutating v2 breaks v2 AND cascades to v3!)
  const liveChain = React.useMemo(() => {
    let prev = ZERO_HASH;
    return anchoredChain.map((item) => {
      const effectivePayload =
        tamperedV2 && item.version === 2
          ? { ...item.payload, plan: 'ALTERED: Dosage modified without clinician amendment!' }
          : item.payload;
      const recomputedHash = hashRecord({ ...effectivePayload, prevHash: prev }, item.salt);
      const valid = recomputedHash === item.anchoredHash;
      const out = {
        ...item,
        effectivePayload,
        livePrevHash: prev,
        recomputedHash,
        valid,
      };
      prev = recomputedHash;
      return out;
    });
  }, [anchoredChain, tamperedV2]);

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-10">
      <div className="space-y-2">
        <h1 className="text-[28px] font-bold text-text sm:text-[32px]">
          How Blockchain Protects Your Health Records
        </h1>
        <p className="max-w-3xl text-[15px] text-muted">
          Every clinical record version is canonicalised, combined with a random 16-byte salt stored
          inside the encrypted envelope, hashed with keccak256, and chained to the previous version&apos;s
          hash on-chain. Try tampering with Version 2 below to see instant cryptographic detection.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant={tamperedV2 ? 'secondary' : 'danger'}
          onClick={() => {
            setTamperedV2((t) => !t);
          }}
        >
          {tamperedV2 ? (
            <>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Restore Authentic Record
            </>
          ) : (
            <>
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              Simulate Database Tamper on v2
            </>
          )}
        </Button>
        <Button asChild variant="outline">
          <Link to="/verify">Try Public Verification</Link>
        </Button>
      </div>

      {/* Animated Hash-Chain Diagram */}
      <div className="grid gap-4 lg:grid-cols-3">
        {liveChain.map((node, idx) => (
          <div key={node.version} className="flex flex-col items-stretch gap-3 lg:flex-row lg:items-center">
            <Card
              className={cn(
                'flex-1 transition-all duration-300',
                node.valid
                  ? 'border-success/40'
                  : 'border-danger ring-2 ring-danger/30',
              )}
            >
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-[15px]">{node.label}</CardTitle>
                  <ChainBadge status={node.valid ? 'VERIFIED' : 'TAMPERED'} />
                </div>
                <CardDescription>
                  {node.valid
                    ? 'Recomputed salted hash matches on-chain RecordRegistry'
                    : 'Hash mismatch! Chain broken from this version onward'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-[12px]">
                <div className="rounded-control bg-surface-subtle p-2.5">
                  <p className="font-medium text-text">{node.effectivePayload.diagnosis}</p>
                  <p className={cn('mt-1', node.valid ? 'text-muted' : 'font-semibold text-danger')}>
                    {node.effectivePayload.plan}
                  </p>
                </div>
                <div className="space-y-1.5">
                  <div>
                    <p className="mb-0.5 text-muted">prevHash</p>
                    <HashDisplay hash={node.livePrevHash} head={6} tail={4} />
                  </div>
                  <div>
                    <p className="mb-0.5 text-muted">On-Chain Anchored Hash</p>
                    <HashDisplay hash={node.anchoredHash} head={6} tail={4} />
                  </div>
                  <div>
                    <p className="mb-0.5 text-muted">Live Recomputed Hash</p>
                    <HashDisplay
                      hash={node.recomputedHash}
                      head={6}
                      tail={4}
                      className={node.valid ? 'border-success/40' : 'border-danger text-danger'}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            {idx < liveChain.length - 1 ? (
              <div className="flex justify-center text-muted" aria-hidden="true">
                <ArrowRight className="hidden h-5 w-5 lg:block" />
                <ArrowDown className="h-5 w-5 lg:hidden" />
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <Card className="border-primary/30 bg-primary-soft/30 p-5">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div className="space-y-1 text-[14px]">
            <p className="font-semibold text-text">Why the random 16-byte salt matters</p>
            <p className="text-muted">
              Without a secret salt inside the encrypted record, someone with access to the public
              blockchain could guess low-entropy values like &ldquo;Blood Group: O+&rdquo; and compare
              hashes. Salting makes brute-force guessing computationally infeasible while still
              letting authorised verifiers prove zero tampering.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}

