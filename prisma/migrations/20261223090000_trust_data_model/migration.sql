-- Trust data model (BE-141).
--
-- * trust_score_history keeps one row per change of a user's computed trust
--   score. trust_scores (the per-user summary) and users.trustScore are caches
--   of the newest row.
-- * trust_events and trust_score_history are append-only: a row can never be
--   updated, and it can only be removed by a foreign-key cascade (account
--   erasure removing the user, or a source event being purged). A direct
--   DELETE is rejected.

-- CreateTable
CREATE TABLE "trust_score_history" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "band" TEXT NOT NULL,
    "algorithm_version" TEXT NOT NULL,
    "event_count" INTEGER NOT NULL DEFAULT 0,
    "computed_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trust_score_history_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "trust_score_history_score_range" CHECK ("score" >= 0 AND "score" <= 100)
);

-- CreateIndex
CREATE INDEX "trust_score_history_user_id_computed_at_idx" ON "trust_score_history"("user_id", "computed_at");

-- AddForeignKey
ALTER TABLE "trust_score_history" ADD CONSTRAINT "trust_score_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Append-only guard shared by both tables. Foreign-key cascades run inside the
-- referential-integrity trigger of the parent table, so they arrive here with
-- pg_trigger_depth() > 1; a DELETE issued directly by a client arrives at depth 1.
CREATE OR REPLACE FUNCTION "trust_append_only_reject_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION '% is append-only: % is not permitted', TG_TABLE_NAME, TG_OP
      USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS "trust_events_append_only" ON "trust_events";
CREATE TRIGGER "trust_events_append_only"
BEFORE UPDATE OR DELETE ON "trust_events"
FOR EACH ROW EXECUTE FUNCTION "trust_append_only_reject_mutation"();

DROP TRIGGER IF EXISTS "trust_score_history_append_only" ON "trust_score_history";
CREATE TRIGGER "trust_score_history_append_only"
BEFORE UPDATE OR DELETE ON "trust_score_history"
FOR EACH ROW EXECUTE FUNCTION "trust_append_only_reject_mutation"();

-- Seed the history with the current snapshot of every scored user so the
-- newest history row and the cached score agree from day one.
INSERT INTO "trust_score_history" ("id", "user_id", "score", "band", "algorithm_version", "event_count", "computed_at")
SELECT gen_random_uuid()::text, ts."user_id", ts."score", ts."band", ts."algorithm_version", ts."event_count", ts."calculated_at"
FROM "trust_scores" ts;
