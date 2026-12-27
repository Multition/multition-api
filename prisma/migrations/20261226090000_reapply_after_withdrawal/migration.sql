-- Keep all attempts. Withdrawn rows no longer consume the unique blocking slot.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE UNIQUE INDEX "application_blocking_attempt_new"
  ON "application" ("post_id", "applicant_id")
  WHERE "status" NOT IN ('ACCEPTED', 'WITHDRAWN')
    AND NOT ("status" = 'CLOSED' AND "closed_reason" = 'ALREADY_IN_TEAM');
DROP INDEX "application_one_blocking_attempt_per_post_applicant";
ALTER INDEX "application_blocking_attempt_new"
  RENAME TO "application_one_blocking_attempt_per_post_applicant";
COMMIT;
