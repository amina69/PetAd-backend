-- Dispute data model (BE-091 / BE-094)

ALTER TYPE "EventEntityType" ADD VALUE IF NOT EXISTS 'DISPUTE';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'DISPUTE_EVIDENCE_ADDED';

DO $$
BEGIN
  CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "DisputeReason" AS ENUM ('PET_CONDITION', 'CUSTODY_VIOLATION', 'PAYMENT_ISSUE', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "disputes" (
  "id" TEXT NOT NULL,
  "adoption_id" TEXT,
  "custody_id" TEXT,
  "escrow_id" TEXT,
  "reason" "DisputeReason" NOT NULL,
  "description" TEXT,
  "status" "DisputeStatus" NOT NULL DEFAULT 'OPEN',
  "resolution" TEXT,
  "filed_by_id" TEXT NOT NULL,
  "resolved_by_id" TEXT,
  "filed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "disputes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "disputes_adoption_id_fkey" FOREIGN KEY ("adoption_id") REFERENCES "adoptions"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "disputes_custody_id_fkey" FOREIGN KEY ("custody_id") REFERENCES "custodies"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "disputes_escrow_id_fkey" FOREIGN KEY ("escrow_id") REFERENCES "escrows"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "disputes_filed_by_id_fkey" FOREIGN KEY ("filed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "disputes_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "disputes_one_entity_check" CHECK (
    ("adoption_id" IS NOT NULL)::int +
    ("custody_id" IS NOT NULL)::int +
    ("escrow_id" IS NOT NULL)::int = 1
  )
);

CREATE INDEX IF NOT EXISTS "disputes_status_created_at_idx" ON "disputes"("status", "created_at");
CREATE INDEX IF NOT EXISTS "disputes_adoption_id_idx" ON "disputes"("adoption_id");
CREATE INDEX IF NOT EXISTS "disputes_custody_id_idx" ON "disputes"("custody_id");
CREATE INDEX IF NOT EXISTS "disputes_escrow_id_idx" ON "disputes"("escrow_id");
CREATE INDEX IF NOT EXISTS "disputes_filed_by_id_idx" ON "disputes"("filed_by_id");

CREATE TABLE IF NOT EXISTS "dispute_comments" (
  "id" TEXT NOT NULL,
  "dispute_id" TEXT NOT NULL,
  "author_id" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "dispute_comments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "dispute_comments_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "dispute_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "dispute_comments_dispute_id_created_at_idx" ON "dispute_comments"("dispute_id", "created_at");

CREATE TABLE IF NOT EXISTS "dispute_evidence" (
  "id" TEXT NOT NULL,
  "dispute_id" TEXT NOT NULL,
  "document_id" TEXT NOT NULL,
  "sha256" TEXT,
  "added_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "dispute_evidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "dispute_evidence_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "dispute_evidence_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "dispute_evidence_added_by_id_fkey" FOREIGN KEY ("added_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "dispute_evidence_dispute_id_document_id_key" UNIQUE ("dispute_id", "document_id")
);

CREATE INDEX IF NOT EXISTS "dispute_evidence_dispute_id_idx" ON "dispute_evidence"("dispute_id");
CREATE INDEX IF NOT EXISTS "dispute_evidence_document_id_idx" ON "dispute_evidence"("document_id");
EOF
echo done