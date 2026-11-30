-- Refund requests, review moderation state, rating summaries and badges.
-- These build on the payments and trust epics that already landed on main, so
-- this migration only adds the new objects instead of redefining payments.

-- CreateEnum
CREATE TYPE "RefundRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'PARTIALLY_APPROVED', 'DENIED');
CREATE TYPE "ReviewReportStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');
CREATE TYPE "BadgeCode" AS ENUM ('ID_VERIFIED', 'TRUSTED_ADOPTER', 'VERIFIED_SHELTER', 'CLEAN_RECORD_12M');
CREATE TYPE "UserBadgeStatus" AS ENUM ('AWARDED', 'REVOKED');

-- AlterEnum
-- "ReviewStatus" already exists on main; moderation adds the terminal DELETED state.
ALTER TYPE "ReviewStatus" ADD VALUE IF NOT EXISTS 'DELETED';
ALTER TYPE "EventEntityType" ADD VALUE 'PAYMENT';
ALTER TYPE "EventEntityType" ADD VALUE 'BADGE';
ALTER TYPE "EventType" ADD VALUE 'PAYMENT_REFUNDED';
ALTER TYPE "EventType" ADD VALUE 'REFUND_REQUESTED';
ALTER TYPE "EventType" ADD VALUE 'REFUND_APPROVED';
ALTER TYPE "EventType" ADD VALUE 'REFUND_DENIED';
ALTER TYPE "EventType" ADD VALUE 'REVIEW_REPORTED';
ALTER TYPE "EventType" ADD VALUE 'REVIEW_HIDDEN';
ALTER TYPE "EventType" ADD VALUE 'REVIEW_RESTORED';
ALTER TYPE "EventType" ADD VALUE 'REVIEW_DELETED';
ALTER TYPE "EventType" ADD VALUE 'RATING_SUMMARY_UPDATED';
ALTER TYPE "EventType" ADD VALUE 'BADGE_AWARDED';
ALTER TYPE "EventType" ADD VALUE 'BADGE_REVOKED';

-- AlterTable
ALTER TABLE "users" ADD COLUMN "rating_average" DOUBLE PRECISION,
ADD COLUMN "rating_count" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN "status" "ReviewStatus" NOT NULL DEFAULT 'VISIBLE',
ADD COLUMN "moderation_reason" TEXT,
ADD COLUMN "moderated_by_id" TEXT,
ADD COLUMN "moderated_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "review_reports" ADD COLUMN "status" "ReviewReportStatus" NOT NULL DEFAULT 'OPEN',
ADD COLUMN "resolved_by_id" TEXT,
ADD COLUMN "resolution_note" TEXT,
ADD COLUMN "resolved_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "refund_requests" (
    "id" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "requester_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "requested_amount_minor" BIGINT,
    "approved_amount_minor" BIGINT,
    "status" "RefundRequestStatus" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" TEXT,
    "decision_reason" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "refund_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "badge_definitions" (
    "id" TEXT NOT NULL,
    "code" "BadgeCode" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "criteria" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "badge_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_badges" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "definition_id" TEXT NOT NULL,
    "status" "UserBadgeStatus" NOT NULL DEFAULT 'AWARDED',
    "supporting_event_ids" TEXT[],
    "reason" TEXT,
    "awarded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_badges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "refund_requests_payment_id_idx" ON "refund_requests"("payment_id");

-- CreateIndex
CREATE INDEX "refund_requests_status_created_at_idx" ON "refund_requests"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "badge_definitions_code_key" ON "badge_definitions"("code");

-- CreateIndex
CREATE UNIQUE INDEX "user_badges_user_id_definition_id_key" ON "user_badges"("user_id", "definition_id");

-- CreateIndex
CREATE INDEX "user_badges_user_id_status_idx" ON "user_badges"("user_id", "status");

-- CreateIndex
CREATE INDEX "reviews_status_created_at_idx" ON "reviews"("status", "created_at");

-- CreateIndex
CREATE INDEX "review_reports_status_created_at_idx" ON "review_reports"("status", "created_at");

-- AddForeignKey
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_moderated_by_id_fkey" FOREIGN KEY ("moderated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_reports" ADD CONSTRAINT "review_reports_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_badges" ADD CONSTRAINT "user_badges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_badges" ADD CONSTRAINT "user_badges_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "badge_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
