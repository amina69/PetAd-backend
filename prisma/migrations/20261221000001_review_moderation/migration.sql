ALTER TYPE "EventType" ADD VALUE 'REVIEW_MODERATED';
CREATE TYPE "ReviewVisibility" AS ENUM ('VISIBLE', 'HIDDEN', 'DELETED');
ALTER TABLE "reviews" ADD COLUMN "visibility" "ReviewVisibility" NOT NULL DEFAULT 'VISIBLE';
ALTER TABLE "review_reports" ADD COLUMN "resolved_at" TIMESTAMP(3);
CREATE INDEX "reviews_subject_id_visibility_created_at_idx" ON "reviews" ("subject_id", "visibility", "created_at");
CREATE INDEX "review_reports_resolved_at_created_at_idx" ON "review_reports" ("resolved_at", "created_at");
