ALTER TYPE "EventType" ADD VALUE 'TRUST_BADGE_AWARDED';
ALTER TYPE "EventType" ADD VALUE 'TRUST_BADGE_REVOKED';

CREATE TABLE "badge_definitions" (
    "code" TEXT PRIMARY KEY,
    "label" TEXT NOT NULL
);

CREATE TABLE "user_badges" (
    "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "badge_code" TEXT NOT NULL REFERENCES "badge_definitions"("code"),
    "supporting_event_ids" TEXT[] NOT NULL,
    "awarded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("user_id", "badge_code")
);

INSERT INTO "badge_definitions" ("code", "label")
VALUES ('TRUSTED_ADOPTER', 'Trusted adopter');
