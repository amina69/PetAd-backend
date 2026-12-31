-- BE-101: persisted in-app notifications.
-- BE-095 / BE-099: dispute workflow state machine and filtered listing model.
--
-- The base "disputes" table and its status/reason enums are created by
-- 20261223130000_add_dispute_data_model. This migration extends them with the
-- workflow fields and adds the notifications model.

-- Extend event enums used by the dispute state machine and audit trail.
ALTER TYPE "EventEntityType" ADD VALUE IF NOT EXISTS 'DISPUTE';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'DISPUTE_ASSIGNED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'DISPUTE_WITHDRAWN';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'DISPUTE_EVIDENCE_ADDED';

-- Extend the base dispute enums with workflow values.
ALTER TYPE "DisputeStatus" ADD VALUE IF NOT EXISTS 'WITHDRAWN';

ALTER TYPE "DisputeReason" ADD VALUE IF NOT EXISTS 'NOT_AS_DESCRIBED';
ALTER TYPE "DisputeReason" ADD VALUE IF NOT EXISTS 'NO_SHOW';
ALTER TYPE "DisputeReason" ADD VALUE IF NOT EXISTS 'PET_UNWELL';
ALTER TYPE "DisputeReason" ADD VALUE IF NOT EXISTS 'DAMAGE';
ALTER TYPE "DisputeReason" ADD VALUE IF NOT EXISTS 'PAYMENT';
ALTER TYPE "DisputeReason" ADD VALUE IF NOT EXISTS 'FRAUD';

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "NotificationType" AS ENUM (
    'APPROVAL_STATUS',
    'DISPUTE_UPDATE',
    'CUSTODY_STATUS',
    'ADOPTION_STATUS',
    'SEARCH_MATCH',
    'SYSTEM'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "DisputeEntityType" AS ENUM (
    'ADOPTION',
    'CUSTODY',
    'ESCROW',
    'PAYMENT'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "DisputeOutcome" AS ENUM (
    'RELEASE_TO_OWNER',
    'REFUND_TO_HOLDER',
    'SPLIT'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "notifications" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "type" "NotificationType" NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "data" JSONB,
  "related_entity_route" TEXT,
  "read_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retention_days" INTEGER NOT NULL DEFAULT 0,
  "expires_at" TIMESTAMP(3),

  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- Extend the existing disputes table with workflow columns.
ALTER TABLE "disputes"
  ADD COLUMN IF NOT EXISTS "entity_type" "DisputeEntityType",
  ADD COLUMN IF NOT EXISTS "entity_id" TEXT,
  ADD COLUMN IF NOT EXISTS "raised_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "respondent_id" TEXT,
  ADD COLUMN IF NOT EXISTS "assignee_id" TEXT,
  ADD COLUMN IF NOT EXISTS "outcome" "DisputeOutcome",
  ADD COLUMN IF NOT EXISTS "resolution_note" TEXT,
  ADD COLUMN IF NOT EXISTS "withdrawn_at" TIMESTAMP(3);

-- Backfill the workflow filer from the legacy filer column for existing rows.
UPDATE "disputes"
  SET "raised_by_id" = "filed_by_id"
  WHERE "raised_by_id" IS NULL;

-- CreateIndex
-- Unread-count and cursor queries are served by this composite index.
CREATE INDEX IF NOT EXISTS "notifications_user_id_read_at_created_at_idx"
  ON "notifications"("user_id", "read_at", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "notifications_user_id_created_at_id_idx"
  ON "notifications"("user_id", "created_at", "id");
CREATE INDEX IF NOT EXISTS "notifications_user_id_type_idx"
  ON "notifications"("user_id", "type");

CREATE INDEX IF NOT EXISTS "disputes_status_idx" ON "disputes"("status");
CREATE INDEX IF NOT EXISTS "disputes_reason_idx" ON "disputes"("reason");
CREATE INDEX IF NOT EXISTS "disputes_entity_type_entity_id_idx"
  ON "disputes"("entity_type", "entity_id");
CREATE INDEX IF NOT EXISTS "disputes_raised_by_id_idx" ON "disputes"("raised_by_id");
CREATE INDEX IF NOT EXISTS "disputes_respondent_id_idx" ON "disputes"("respondent_id");
CREATE INDEX IF NOT EXISTS "disputes_assignee_id_idx" ON "disputes"("assignee_id");
CREATE INDEX IF NOT EXISTS "disputes_created_at_idx" ON "disputes"("created_at");

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "notifications"
    ADD CONSTRAINT "notifications_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "disputes"
    ADD CONSTRAINT "disputes_raised_by_id_fkey"
    FOREIGN KEY ("raised_by_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "disputes"
    ADD CONSTRAINT "disputes_respondent_id_fkey"
    FOREIGN KEY ("respondent_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "disputes"
    ADD CONSTRAINT "disputes_assignee_id_fkey"
    FOREIGN KEY ("assignee_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
