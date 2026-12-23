-- BE-111: generalise the Document model.
-- BE-113: content-based upload metadata (sha256, kind, status, soft delete).
-- BE-109: conversations, messages and attachments.
-- BE-110: live delivery support, blocks and immutable moderation reports.

-- AlterEnum
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'DOCUMENT_REJECTED';

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "DocumentKind" AS ENUM ('ID', 'PROOF_OF_ADDRESS', 'VACCINATION', 'EVIDENCE', 'MESSAGE_ATTACHMENT', 'OTHER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "DocumentEntityType" AS ENUM ('ADOPTION', 'CUSTODY', 'DISPUTE', 'MESSAGE', 'HEALTH_RECORD', 'PROFILE', 'OTHER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "ReportTargetType" AS ENUM ('CONVERSATION', 'MESSAGE', 'USER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "ReportStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Generalise documents. New columns have defaults or are nullable so any
-- existing row keeps working. `adoptionId` is retained and now nullable.
ALTER TABLE "documents"
  ADD COLUMN IF NOT EXISTS "entityType" "DocumentEntityType" NOT NULL DEFAULT 'ADOPTION',
  ADD COLUMN IF NOT EXISTS "entityId" TEXT,
  ADD COLUMN IF NOT EXISTS "kind" "DocumentKind" NOT NULL DEFAULT 'OTHER',
  ADD COLUMN IF NOT EXISTS "status" "DocumentVerificationStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT,
  ADD COLUMN IF NOT EXISTS "sha256" TEXT,
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "documents" ALTER COLUMN "adoptionId" DROP NOT NULL;

-- Backfill: every existing document belongs to its adoption and keeps its
-- previous verification state. No data is removed.
UPDATE "documents"
SET "entityType" = 'ADOPTION',
    "entityId" = "adoptionId"
WHERE "entityId" IS NULL
  AND "adoptionId" IS NOT NULL;

UPDATE "documents"
SET "status" = "verificationStatus"
WHERE "verificationStatus" <> 'PENDING'
  AND "status" = 'PENDING';

CREATE INDEX IF NOT EXISTS "documents_status_idx" ON "documents"("status");
CREATE INDEX IF NOT EXISTS "documents_kind_idx" ON "documents"("kind");
CREATE INDEX IF NOT EXISTS "documents_entityType_entityId_idx" ON "documents"("entityType", "entityId");
CREATE INDEX IF NOT EXISTS "documents_deletedAt_idx" ON "documents"("deletedAt");
CREATE INDEX IF NOT EXISTS "documents_uploadedById_idx" ON "documents"("uploadedById");
CREATE INDEX IF NOT EXISTS "documents_adoptionId_idx" ON "documents"("adoptionId");

-- CreateTable conversations
CREATE TABLE "conversations" (
    "id" TEXT NOT NULL,
    "pet_id" TEXT NOT NULL,
    "participant_one_id" TEXT NOT NULL,
    "participant_two_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "conversation_participants" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "last_read_at" TIMESTAMP(3),
    "last_read_message_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversation_participants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "messages" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "message_attachments" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_attachments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "blocks" (
    "id" TEXT NOT NULL,
    "blocker_id" TEXT NOT NULL,
    "blocked_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blocks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "reports" (
    "id" TEXT NOT NULL,
    "reporter_id" TEXT NOT NULL,
    "target_type" "ReportTargetType" NOT NULL,
    "target_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "details" TEXT,
    "status" "ReportStatus" NOT NULL DEFAULT 'OPEN',
    "evidence" JSONB,
    "conversation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "conversations_pet_id_participant_one_id_participant_two_id_key"
  ON "conversations"("pet_id", "participant_one_id", "participant_two_id");
CREATE INDEX "conversations_participant_one_id_idx" ON "conversations"("participant_one_id");
CREATE INDEX "conversations_participant_two_id_idx" ON "conversations"("participant_two_id");

CREATE UNIQUE INDEX "conversation_participants_conversation_id_user_id_key"
  ON "conversation_participants"("conversation_id", "user_id");
CREATE INDEX "conversation_participants_user_id_idx" ON "conversation_participants"("user_id");

CREATE INDEX "messages_conversation_id_created_at_id_idx"
  ON "messages"("conversation_id", "created_at" DESC, "id");
CREATE INDEX "messages_sender_id_idx" ON "messages"("sender_id");

CREATE UNIQUE INDEX "message_attachments_message_id_document_id_key"
  ON "message_attachments"("message_id", "document_id");
CREATE INDEX "message_attachments_document_id_idx" ON "message_attachments"("document_id");

CREATE UNIQUE INDEX "blocks_blocker_id_blocked_id_key" ON "blocks"("blocker_id", "blocked_id");
CREATE INDEX "blocks_blocked_id_idx" ON "blocks"("blocked_id");

CREATE INDEX "reports_target_type_target_id_idx" ON "reports"("target_type", "target_id");
CREATE INDEX "reports_reporter_id_idx" ON "reports"("reporter_id");
CREATE INDEX "reports_status_idx" ON "reports"("status");

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_pet_id_fkey"
  FOREIGN KEY ("pet_id") REFERENCES "pets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_participant_one_id_fkey"
  FOREIGN KEY ("participant_one_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_participant_two_id_fkey"
  FOREIGN KEY ("participant_two_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_fkey"
  FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_message_id_fkey"
  FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocker_id_fkey"
  FOREIGN KEY ("blocker_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocked_id_fkey"
  FOREIGN KEY ("blocked_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_id_fkey"
  FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Evidence snapshots are immutable once written. Any update that changes the
-- evidence payload is rejected at the database level; there is also no API
-- endpoint that can edit a report.
CREATE OR REPLACE FUNCTION "reports_evidence_immutable"() RETURNS trigger AS $$
BEGIN
  IF NEW."evidence" IS DISTINCT FROM OLD."evidence" THEN
    RAISE EXCEPTION 'Report evidence snapshot is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "reports_evidence_immutable_trigger" ON "reports";
CREATE TRIGGER "reports_evidence_immutable_trigger"
  BEFORE UPDATE ON "reports"
  FOR EACH ROW EXECUTE FUNCTION "reports_evidence_immutable"();
