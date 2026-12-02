-- CreateEnum
CREATE TYPE "VerificationTokenType" AS ENUM ('EMAIL_VERIFY', 'PASSWORD_RESET', 'STAFF_INVITE', 'EMAIL_OTP', 'CONSENT_OTP');

-- CreateEnum
CREATE TYPE "WalletAnomalyType" AS ENUM ('CONSENT_AFTER_NEW_WALLET', 'EXCESSIVE_WALLET_CHURN');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "WalletRecoveryStatus" ADD VALUE 'APPROVED';
ALTER TYPE "WalletRecoveryStatus" ADD VALUE 'REJECTED';

-- AlterTable
ALTER TABLE "access_logs" ADD COLUMN     "actorIdentityId" TEXT,
ADD COLUMN     "details" JSONB;

-- AlterTable
ALTER TABLE "break_glass_events" ADD COLUMN     "reasonCategory" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "chain_jobs" ADD COLUMN     "idempotencyKey" TEXT;

-- AlterTable
ALTER TABLE "clinical_records" ADD COLUMN     "chainRecordId" TEXT NOT NULL,
ADD COLUMN     "scope" INTEGER NOT NULL DEFAULT 128;

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "familyId" TEXT,
ADD COLUMN     "mfaVerifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "emailVerifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "wallet_recovery_requests" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "executedAt" TIMESTAMP(3),
ADD COLUMN     "reason" TEXT;

-- CreateTable
CREATE TABLE "verification_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "email" TEXT NOT NULL,
    "type" "VerificationTokenType" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "metadata" JSONB,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "login_histories" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "email" TEXT NOT NULL,
    "ip" TEXT,
    "ua" TEXT,
    "success" BOOLEAN NOT NULL,
    "reason" TEXT,
    "mfaMethod" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_histories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_anomalies" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "identityId" TEXT NOT NULL,
    "walletId" TEXT,
    "type" "WalletAnomalyType" NOT NULL,
    "details" JSONB NOT NULL,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_anomalies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "verification_tokens_tokenHash_key" ON "verification_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "verification_tokens_email_type_idx" ON "verification_tokens"("email", "type");

-- CreateIndex
CREATE INDEX "verification_tokens_expiresAt_idx" ON "verification_tokens"("expiresAt");

-- CreateIndex
CREATE INDEX "login_histories_userId_createdAt_idx" ON "login_histories"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "login_histories_email_createdAt_idx" ON "login_histories"("email", "createdAt");

-- CreateIndex
CREATE INDEX "wallet_anomalies_identityId_createdAt_idx" ON "wallet_anomalies"("identityId", "createdAt");

-- CreateIndex
CREATE INDEX "wallet_anomalies_acknowledgedAt_idx" ON "wallet_anomalies"("acknowledgedAt");

-- CreateIndex
CREATE UNIQUE INDEX "chain_jobs_idempotencyKey_key" ON "chain_jobs"("idempotencyKey");

-- CreateIndex
CREATE INDEX "clinical_records_chainRecordId_idx" ON "clinical_records"("chainRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "clinical_records_chainRecordId_version_key" ON "clinical_records"("chainRecordId", "version");

-- CreateIndex
CREATE INDEX "sessions_familyId_idx" ON "sessions"("familyId");

-- AddForeignKey
ALTER TABLE "verification_tokens" ADD CONSTRAINT "verification_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "login_histories" ADD CONSTRAINT "login_histories_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_recovery_requests" ADD CONSTRAINT "wallet_recovery_requests_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_anomalies" ADD CONSTRAINT "wallet_anomalies_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_anomalies" ADD CONSTRAINT "wallet_anomalies_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "wallets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_anomalies" ADD CONSTRAINT "wallet_anomalies_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

