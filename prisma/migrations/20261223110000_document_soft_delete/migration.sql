-- Document list, get, delete and signed downloads (BE-112).
--
-- Documents are soft deleted: the row and the stored file are kept for
-- audit, and every API read treats a row with "deletedAt" set as missing.
-- DOCUMENT_REJECTED is the event the admin reject action already logged;
-- DOCUMENT_DELETED records a soft delete.

-- AlterEnum
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'DOCUMENT_REJECTED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'DOCUMENT_DELETED';

-- AlterTable
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "deletedById" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "documents_adoptionId_deletedAt_idx" ON "documents"("adoptionId", "deletedAt");
