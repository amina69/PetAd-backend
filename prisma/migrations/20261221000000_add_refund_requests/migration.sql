CREATE TABLE "payment_refund_requests" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "payment_id" TEXT NOT NULL REFERENCES "payments"("id"),
  "reason" TEXT NOT NULL CHECK (char_length("reason") >= 20),
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "decided_by" TEXT REFERENCES "users"("id"),
  "decision_reason" TEXT,
  "approved_amount_minor" BIGINT CHECK ("approved_amount_minor" > 0),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decided_at" TIMESTAMP(3),
  CONSTRAINT "refund_request_decision_state" CHECK (
    ("status" = 'PENDING' AND "decided_by" IS NULL AND "decision_reason" IS NULL AND "approved_amount_minor" IS NULL AND "decided_at" IS NULL)
    OR ("status" = 'DENIED' AND "decided_by" IS NOT NULL AND "decision_reason" IS NOT NULL AND char_length("decision_reason") >= 1 AND "approved_amount_minor" IS NULL AND "decided_at" IS NOT NULL)
    OR ("status" = 'APPROVED_PENDING_SETTLEMENT' AND "decided_by" IS NOT NULL AND "decision_reason" IS NOT NULL AND char_length("decision_reason") >= 1 AND "approved_amount_minor" IS NOT NULL AND "decided_at" IS NOT NULL)
  )
);
CREATE INDEX "payment_refund_requests_payment_idx" ON "payment_refund_requests"("payment_id", "created_at");
CREATE UNIQUE INDEX "payment_refund_requests_open_key" ON "payment_refund_requests"("payment_id") WHERE "status" IN ('PENDING', 'APPROVED_PENDING_SETTLEMENT');
