-- CreateEnum
CREATE TYPE "MergeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'MERGED');

-- CreateEnum
CREATE TYPE "ErasureRequestType" AS ENUM ('CRYPTO_SHRED', 'RESTRICT');

-- CreateEnum
CREATE TYPE "ErasureRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "DrugInteractionSeverity" AS ENUM ('MILD', 'MODERATE', 'SEVERE', 'CONTRAINDICATED');

-- AlterEnum
ALTER TYPE "DispenseStatus" ADD VALUE 'REJECTED';

-- AlterEnum
ALTER TYPE "FacilityStatus" ADD VALUE 'PENDING';

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "reminderSentAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "clinical_records" ADD COLUMN     "encounterStatus" TEXT,
ADD COLUMN     "signedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "dispenses" ADD COLUMN     "overrideReason" TEXT,
ADD COLUMN     "warnings" JSONB;

-- AlterTable
ALTER TABLE "lab_orders" ADD COLUMN     "abnormalFlag" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "collectedAt" TIMESTAMP(3),
ADD COLUMN     "criticalFlag" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "publishedAt" TIMESTAMP(3),
ADD COLUMN     "receivedAt" TIMESTAMP(3),
ADD COLUMN     "specimenId" TEXT,
ADD COLUMN     "specimenType" TEXT,
ADD COLUMN     "verifiedAt" TIMESTAMP(3),
ADD COLUMN     "verifiedById" TEXT;

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "demographicsVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "emergencyProfile" JSONB,
ADD COLUMN     "emergencyTokenHash" TEXT,
ADD COLUMN     "phoneHash" TEXT;

-- CreateTable
CREATE TABLE "icd10_codes" (
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "isSensitive" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "icd10_codes_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "loinc_tests" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "specimenType" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "refLow" DOUBLE PRECISION,
    "refHigh" DOUBLE PRECISION,
    "criticalLow" DOUBLE PRECISION,
    "criticalHigh" DOUBLE PRECISION,
    "refText" TEXT,

    CONSTRAINT "loinc_tests_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "drug_catalog" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "genericName" TEXT NOT NULL,
    "brandName" TEXT NOT NULL,
    "atcClass" TEXT NOT NULL,
    "dosageForm" TEXT NOT NULL,
    "strength" TEXT NOT NULL,
    "maxDailyDose" TEXT,
    "contraindicatedAllergies" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drug_catalog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drug_interactions" (
    "id" TEXT NOT NULL,
    "drugACode" TEXT NOT NULL,
    "drugBCode" TEXT NOT NULL,
    "severity" "DrugInteractionSeverity" NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "drug_interactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "immunization_schedules" (
    "id" TEXT NOT NULL,
    "vaccineCode" TEXT NOT NULL,
    "vaccineName" TEXT NOT NULL,
    "doseNumber" INTEGER NOT NULL,
    "targetAgeLabel" TEXT NOT NULL,
    "targetAgeWeeks" INTEGER NOT NULL,
    "route" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "notes" TEXT,

    CONSTRAINT "immunization_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_merge_requests" (
    "id" TEXT NOT NULL,
    "sourcePatientId" TEXT NOT NULL,
    "targetPatientId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "similarityScore" DOUBLE PRECISION NOT NULL,
    "status" "MergeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_merge_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "erasure_requests" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "requestType" "ErasureRequestType" NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "ErasureRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNotes" TEXT,
    "legalRetentionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "erasure_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "icd10_codes_category_idx" ON "icd10_codes"("category");

-- CreateIndex
CREATE INDEX "icd10_codes_isSensitive_idx" ON "icd10_codes"("isSensitive");

-- CreateIndex
CREATE INDEX "loinc_tests_category_idx" ON "loinc_tests"("category");

-- CreateIndex
CREATE UNIQUE INDEX "drug_catalog_code_key" ON "drug_catalog"("code");

-- CreateIndex
CREATE INDEX "drug_catalog_genericName_idx" ON "drug_catalog"("genericName");

-- CreateIndex
CREATE INDEX "drug_catalog_atcClass_idx" ON "drug_catalog"("atcClass");

-- CreateIndex
CREATE INDEX "drug_interactions_drugACode_idx" ON "drug_interactions"("drugACode");

-- CreateIndex
CREATE INDEX "drug_interactions_drugBCode_idx" ON "drug_interactions"("drugBCode");

-- CreateIndex
CREATE UNIQUE INDEX "drug_interactions_drugACode_drugBCode_key" ON "drug_interactions"("drugACode", "drugBCode");

-- CreateIndex
CREATE UNIQUE INDEX "immunization_schedules_vaccineCode_key" ON "immunization_schedules"("vaccineCode");

-- CreateIndex
CREATE INDEX "immunization_schedules_targetAgeWeeks_idx" ON "immunization_schedules"("targetAgeWeeks");

-- CreateIndex
CREATE INDEX "patient_merge_requests_status_idx" ON "patient_merge_requests"("status");

-- CreateIndex
CREATE INDEX "erasure_requests_status_idx" ON "erasure_requests"("status");

-- CreateIndex
CREATE INDEX "erasure_requests_patientId_idx" ON "erasure_requests"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "patients_emergencyTokenHash_key" ON "patients"("emergencyTokenHash");

-- CreateIndex
CREATE INDEX "patients_phoneHash_idx" ON "patients"("phoneHash");

-- CreateIndex
CREATE INDEX "patients_dob_idx" ON "patients"("dob");

-- AddForeignKey
ALTER TABLE "patient_merge_requests" ADD CONSTRAINT "patient_merge_requests_sourcePatientId_fkey" FOREIGN KEY ("sourcePatientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_merge_requests" ADD CONSTRAINT "patient_merge_requests_targetPatientId_fkey" FOREIGN KEY ("targetPatientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_merge_requests" ADD CONSTRAINT "patient_merge_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_merge_requests" ADD CONSTRAINT "patient_merge_requests_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "erasure_requests" ADD CONSTRAINT "erasure_requests_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "erasure_requests" ADD CONSTRAINT "erasure_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "erasure_requests" ADD CONSTRAINT "erasure_requests_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

