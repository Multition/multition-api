ALTER TYPE "notification_type" ADD VALUE 'TEAM_MEMBER_REMOVED';

ALTER TABLE "notification"
  ADD COLUMN "dismissed_at" TIMESTAMPTZ(3),
  ADD CONSTRAINT "notification_dismissed_after_created" CHECK ("dismissed_at" IS NULL OR "dismissed_at" >= "created_at"),
  DROP CONSTRAINT "notification_source_matches_type",
  ADD CONSTRAINT "notification_source_matches_type" CHECK (
    num_nonnulls("application_id", "chat_request_id", "message_id", "recruitment_post_id") = 1
    AND CASE
      WHEN "type"::text IN ('APPLICATION_SUBMITTED', 'APPLICATION_ACCEPTED', 'APPLICATION_REJECTED',
                           'APPLICATION_WITHDRAWN', 'APPLICATION_CLOSED', 'TEAM_MEMBER_REMOVED') THEN "application_id" IS NOT NULL
      WHEN "type"::text IN ('CHAT_REQUEST_RECEIVED', 'CHAT_REQUEST_ACCEPTED') THEN "chat_request_id" IS NOT NULL
      WHEN "type"::text = 'MESSAGE_RECEIVED' THEN "message_id" IS NOT NULL
      ELSE "recruitment_post_id" IS NOT NULL
    END);

DROP INDEX "application_post_id_applicant_id_key";
CREATE INDEX "application_post_id_applicant_id_idx" ON "application" ("post_id", "applicant_id");
-- Accepted attempts are tracked by their membership. Keep the unique guard for
-- pending attempts and outcomes that continue to block a second submission.
CREATE UNIQUE INDEX "application_one_blocking_attempt_per_post_applicant"
  ON "application" ("post_id", "applicant_id")
  WHERE "status" <> 'ACCEPTED' AND NOT ("status" = 'CLOSED' AND "closed_reason" = 'ALREADY_IN_TEAM');
