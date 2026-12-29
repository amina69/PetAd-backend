-- Approval events, APPROVAL entity type, ApprovalEvaluationMode enum and
-- ApprovalRule model (issues #280, #285, #286). Additive only.

ALTER TYPE "EventEntityType" ADD VALUE IF NOT EXISTS 'APPROVAL';

ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPROVAL_REQUESTED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPROVAL_GRANTED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPROVAL_REJECTED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPROVAL_EXPIRED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPROVAL_REASSIGNED';

DO $$ BEGIN
  CREATE TYPE "ApprovalEvaluationMode" AS ENUM ('SEQUENTIAL', 'PARALLEL');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS "approval_rules" (
    "id" TEXT NOT NULL,
    "request_type" TEXT NOT NULL,
    "required_groups" TEXT[] NOT NULL,
    "quorum" INTEGER NOT NULL DEFAULT 1,
    "mode" "ApprovalEvaluationMode" NOT NULL DEFAULT 'PARALLEL',
    "veto_on_reject" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "approval_rules_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "approval_rules_request_type_key" ON "approval_rules"("request_type");
CREATE INDEX IF NOT EXISTS "approval_rules_request_type_idx" ON "approval_rules"("request_type");
