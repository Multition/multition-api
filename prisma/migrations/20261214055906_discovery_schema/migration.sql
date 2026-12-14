-- CreateEnum
CREATE TYPE "category" AS ENUM ('TECHNOLOGY', 'BUSINESS', 'DESIGN', 'MARKETING', 'FINANCE', 'ENVIRONMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "participation_mode" AS ENUM ('ONLINE', 'IN_PERSON', 'HYBRID');

-- CreateEnum
CREATE TYPE "evidence_kind" AS ENUM ('GITHUB', 'PORTFOLIO', 'PROJECT', 'ACHIEVEMENT');

-- CreateEnum
CREATE TYPE "competition_verification_status" AS ENUM ('PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'MERGED');

-- CreateEnum
CREATE TYPE "team_role" AS ENUM ('CAPTAIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "post_status" AS ENUM ('OPEN', 'CLOSED', 'EXPIRED', 'FILLED');

-- CreateEnum
CREATE TYPE "moderation_closed_reason" AS ENUM ('COMPETITION_REJECTED', 'COMPETITION_MERGE_CONFLICT');

-- CreateEnum
CREATE TYPE "application_status" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN', 'CLOSED');

-- CreateEnum
CREATE TYPE "application_closed_reason" AS ENUM ('POST_CLOSED', 'POST_EXPIRED', 'POST_FILLED', 'ALREADY_IN_TEAM', 'COMPETITION_REJECTED', 'COMPETITION_MERGE_CONFLICT');

-- CreateTable
CREATE TABLE "user_profile" (
    "user_id" UUID NOT NULL,
    "display_name" VARCHAR(80) NOT NULL,
    "avatar_url" VARCHAR(2048),
    "school" VARCHAR(120),
    "bio" VARCHAR(500),
    "desired_role" VARCHAR(80),
    "availability_mode" "participation_mode",
    "min_hours_per_week" SMALLINT,
    "max_hours_per_week" SMALLINT,
    "goal" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_profile_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "profile_skill" (
    "user_id" UUID NOT NULL,
    "skill_name" VARCHAR(48) NOT NULL,
    "position" SMALLINT NOT NULL DEFAULT 0,

    CONSTRAINT "profile_skill_pkey" PRIMARY KEY ("user_id","skill_name")
);

-- CreateTable
CREATE TABLE "profile_interest" (
    "user_id" UUID NOT NULL,
    "category" "category" NOT NULL,

    CONSTRAINT "profile_interest_pkey" PRIMARY KEY ("user_id","category")
);

-- CreateTable
CREATE TABLE "profile_evidence" (
    "evidence_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "kind" "evidence_kind" NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "url" VARCHAR(2048) NOT NULL,
    "position" SMALLINT NOT NULL DEFAULT 0,

    CONSTRAINT "profile_evidence_pkey" PRIMARY KEY ("evidence_id")
);

-- CreateTable
CREATE TABLE "cv_document" (
    "cv_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "object_key" VARCHAR(512) NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMPTZ(3),

    CONSTRAINT "cv_document_pkey" PRIMARY KEY ("cv_id")
);

-- CreateTable
CREATE TABLE "competition" (
    "competition_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" VARCHAR(160) NOT NULL,
    "organizer_name" VARCHAR(160) NOT NULL,
    "category" "category" NOT NULL,
    "description" VARCHAR(3000) NOT NULL DEFAULT '',
    "cover_image_url" VARCHAR(2048),
    "location_label" VARCHAR(120),
    "mode" "participation_mode",
    "registration_deadline_at" TIMESTAMPTZ(3),
    "official_url" VARCHAR(2048) NOT NULL,
    "normalized_official_url" VARCHAR(2048) NOT NULL,
    "min_team_size" SMALLINT,
    "max_team_size" SMALLINT,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "verification_status" "competition_verification_status" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "review_reason" VARCHAR(500),
    "merged_into_competition_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "competition_pkey" PRIMARY KEY ("competition_id")
);

-- CreateTable
CREATE TABLE "team" (
    "team_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "competition_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "target_team_size" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_pkey" PRIMARY KEY ("team_id")
);

-- CreateTable
CREATE TABLE "team_membership" (
    "membership_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "team_id" UUID NOT NULL,
    "competition_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "team_role" NOT NULL,
    "application_id" UUID,
    "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "team_membership_pkey" PRIMARY KEY ("membership_id")
);

-- CreateTable
CREATE TABLE "recruitment_post" (
    "post_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "team_id" UUID NOT NULL,
    "role" VARCHAR(80) NOT NULL,
    "slots_total" SMALLINT NOT NULL,
    "slots_filled" SMALLINT NOT NULL DEFAULT 0,
    "description" VARCHAR(3000) NOT NULL,
    "commitment_mode" "participation_mode" NOT NULL,
    "min_hours_per_week" SMALLINT NOT NULL,
    "max_hours_per_week" SMALLINT NOT NULL,
    "goal" VARCHAR(300),
    "closes_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "post_status" NOT NULL DEFAULT 'OPEN',
    "moderation_closed_reason" "moderation_closed_reason",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_post_pkey" PRIMARY KEY ("post_id")
);

-- CreateTable
CREATE TABLE "recruitment_post_skill" (
    "post_id" UUID NOT NULL,
    "skill_name" VARCHAR(48) NOT NULL,
    "position" SMALLINT NOT NULL DEFAULT 0,

    CONSTRAINT "recruitment_post_skill_pkey" PRIMARY KEY ("post_id","skill_name")
);

-- CreateTable
CREATE TABLE "application" (
    "application_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "post_id" UUID NOT NULL,
    "applicant_id" UUID NOT NULL,
    "cv_id" UUID,
    "message" VARCHAR(1000),
    "status" "application_status" NOT NULL DEFAULT 'PENDING',
    "closed_reason" "application_closed_reason",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "application_pkey" PRIMARY KEY ("application_id")
);

-- CreateIndex
CREATE INDEX "profile_evidence_user_id_position_idx" ON "profile_evidence"("user_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "cv_document_object_key_key" ON "cv_document"("object_key");

-- CreateIndex
CREATE INDEX "cv_document_user_id_idx" ON "cv_document"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "cv_document_cv_id_user_id_key" ON "cv_document"("cv_id", "user_id");

-- CreateIndex
CREATE INDEX "competition_verification_status_featured_category_idx" ON "competition"("verification_status", "featured", "category");

-- CreateIndex
CREATE INDEX "competition_merged_into_competition_id_idx" ON "competition"("merged_into_competition_id");

-- CreateIndex
CREATE INDEX "team_competition_id_idx" ON "team"("competition_id");

-- CreateIndex
CREATE UNIQUE INDEX "team_team_id_competition_id_key" ON "team"("team_id", "competition_id");

-- CreateIndex
CREATE UNIQUE INDEX "team_membership_application_id_key" ON "team_membership"("application_id");

-- CreateIndex
CREATE INDEX "team_membership_team_id_idx" ON "team_membership"("team_id");

-- CreateIndex
CREATE INDEX "team_membership_user_id_idx" ON "team_membership"("user_id");

-- CreateIndex
CREATE INDEX "recruitment_post_team_id_created_at_idx" ON "recruitment_post"("team_id", "created_at");

-- CreateIndex
CREATE INDEX "recruitment_post_status_closes_at_idx" ON "recruitment_post"("status", "closes_at");

-- CreateIndex
CREATE INDEX "recruitment_post_created_at_post_id_idx" ON "recruitment_post"("created_at" DESC, "post_id" DESC);

-- CreateIndex
CREATE INDEX "application_applicant_id_status_idx" ON "application"("applicant_id", "status");

-- CreateIndex
CREATE INDEX "application_post_id_status_idx" ON "application"("post_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "application_post_id_applicant_id_key" ON "application"("post_id", "applicant_id");

-- AddForeignKey
ALTER TABLE "profile_skill" ADD CONSTRAINT "profile_skill_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profile"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profile_interest" ADD CONSTRAINT "profile_interest_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profile"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profile_evidence" ADD CONSTRAINT "profile_evidence_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profile"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cv_document" ADD CONSTRAINT "cv_document_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profile"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "competition" ADD CONSTRAINT "competition_merged_into_competition_id_fkey" FOREIGN KEY ("merged_into_competition_id") REFERENCES "competition"("competition_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team" ADD CONSTRAINT "team_competition_id_fkey" FOREIGN KEY ("competition_id") REFERENCES "competition"("competition_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_membership" ADD CONSTRAINT "team_membership_team_id_competition_id_fkey" FOREIGN KEY ("team_id", "competition_id") REFERENCES "team"("team_id", "competition_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_membership" ADD CONSTRAINT "team_membership_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profile"("user_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_membership" ADD CONSTRAINT "team_membership_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "application"("application_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_post" ADD CONSTRAINT "recruitment_post_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "team"("team_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_post_skill" ADD CONSTRAINT "recruitment_post_skill_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "recruitment_post"("post_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application" ADD CONSTRAINT "application_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "recruitment_post"("post_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application" ADD CONSTRAINT "application_applicant_id_fkey" FOREIGN KEY ("applicant_id") REFERENCES "user_profile"("user_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application" ADD CONSTRAINT "application_cv_id_applicant_id_fkey" FOREIGN KEY ("cv_id", "applicant_id") REFERENCES "cv_document"("cv_id", "user_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ═══════════════════════════════════════════════════════════════════════════
-- Ràng buộc viết tay
-- Prisma không biểu diễn CHECK, partial unique index và hàm SQL trong schema.
-- Phần này giữ các quy tắc dữ liệu của EERD và MVP-CONTRACT ở mức database.
-- ═══════════════════════════════════════════════════════════════════════════

-- Tìm kiếm `q`: khớp chuỗi con, bỏ phân biệt hoa thường và dấu tiếng Việt, gồm đ/Đ → d.
-- Dùng: multition_search_fold(cot) LIKE '%' || multition_search_fold($q) || '%'
-- (escape %, _ và \ trong $q trước khi ghép). Không cần extension nên chạy được trên Supabase.
CREATE FUNCTION "multition_search_fold"(input text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  RETURN lower(translate(normalize(input, NFC),
    'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ',
    'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyydaaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd'));

-- user_profile
ALTER TABLE "user_profile"
  ADD CONSTRAINT "user_profile_display_name_not_blank" CHECK (btrim("display_name") <> ''),
  ADD CONSTRAINT "user_profile_availability_all_or_none" CHECK (
    ("availability_mode" IS NULL AND "min_hours_per_week" IS NULL AND "max_hours_per_week" IS NULL)
    OR ("availability_mode" IS NOT NULL AND "min_hours_per_week" IS NOT NULL AND "max_hours_per_week" IS NOT NULL)),
  ADD CONSTRAINT "user_profile_hours_range" CHECK (
    "min_hours_per_week" IS NULL
    OR ("min_hours_per_week" BETWEEN 0 AND 168 AND "max_hours_per_week" BETWEEN 0 AND 168
        AND "min_hours_per_week" <= "max_hours_per_week"));

ALTER TABLE "profile_skill"
  ADD CONSTRAINT "profile_skill_name_not_blank" CHECK (btrim("skill_name") <> '');

ALTER TABLE "profile_evidence"
  ADD CONSTRAINT "profile_evidence_label_not_blank" CHECK (btrim("label") <> ''),
  ADD CONSTRAINT "profile_evidence_url_https" CHECK ("url" LIKE 'https://%');

-- cv_document: PDF tối đa 5.000.000 byte, tối đa một CV hiện hành mỗi hồ sơ.
ALTER TABLE "cv_document"
  ADD CONSTRAINT "cv_document_size_range" CHECK ("size_bytes" BETWEEN 1 AND 5000000),
  ADD CONSTRAINT "cv_document_retired_after_upload" CHECK ("retired_at" IS NULL OR "retired_at" >= "uploaded_at");
CREATE UNIQUE INDEX "cv_document_one_current_per_user" ON "cv_document" ("user_id") WHERE "retired_at" IS NULL;

-- competition
ALTER TABLE "competition"
  ADD CONSTRAINT "competition_title_not_blank" CHECK (btrim("title") <> ''),
  ADD CONSTRAINT "competition_organizer_not_blank" CHECK (btrim("organizer_name") <> ''),
  ADD CONSTRAINT "competition_official_url_https" CHECK ("official_url" LIKE 'https://%' AND "normalized_official_url" LIKE 'https://%'),
  ADD CONSTRAINT "competition_cover_image_https" CHECK ("cover_image_url" IS NULL OR "cover_image_url" LIKE 'https://%'),
  ADD CONSTRAINT "competition_team_size_range" CHECK (
    ("min_team_size" IS NULL OR "min_team_size" >= 1)
    AND ("max_team_size" IS NULL OR "max_team_size" >= 1)
    AND ("min_team_size" IS NULL OR "max_team_size" IS NULL OR "min_team_size" <= "max_team_size")),
  ADD CONSTRAINT "competition_merge_target_iff_merged" CHECK (
    ("verification_status" = 'MERGED') = ("merged_into_competition_id" IS NOT NULL)
    AND "merged_into_competition_id" IS DISTINCT FROM "competition_id"),
  ADD CONSTRAINT "competition_review_reason_iff_rejected" CHECK (
    ("verification_status" = 'REJECTED') = ("review_reason" IS NOT NULL AND btrim("review_reason") <> ''));
-- URL nguồn chuẩn hóa duy nhất trong các bản ghi đang chờ hoặc đã xác minh.
-- Bản ghi REJECTED/MERGED giữ URL cũ để lưu lịch sử.
CREATE UNIQUE INDEX "competition_active_official_url_key" ON "competition" ("normalized_official_url")
  WHERE "verification_status" IN ('PENDING_VERIFICATION', 'VERIFIED');

-- team
ALTER TABLE "team"
  ADD CONSTRAINT "team_name_not_blank" CHECK (btrim("name") <> ''),
  ADD CONSTRAINT "team_target_size_min" CHECK ("target_team_size" >= 2);

-- team_membership
ALTER TABLE "team_membership"
  ADD CONSTRAINT "team_membership_source" CHECK (
    ("role" = 'CAPTAIN' AND "application_id" IS NULL) OR ("role" = 'MEMBER' AND "application_id" IS NOT NULL)),
  ADD CONSTRAINT "team_membership_ended_after_joined" CHECK ("ended_at" IS NULL OR "ended_at" >= "joined_at");
-- Một tư cách thành viên đang hiệu lực cho mỗi người trong mỗi cuộc thi.
CREATE UNIQUE INDEX "team_membership_one_active_per_competition" ON "team_membership" ("user_id", "competition_id")
  WHERE "ended_at" IS NULL;
-- Một trưởng đội đang hiệu lực cho mỗi đội.
CREATE UNIQUE INDEX "team_membership_one_active_captain" ON "team_membership" ("team_id")
  WHERE "role" = 'CAPTAIN' AND "ended_at" IS NULL;

-- recruitment_post
ALTER TABLE "recruitment_post"
  ADD CONSTRAINT "recruitment_post_role_not_blank" CHECK (btrim("role") <> ''),
  ADD CONSTRAINT "recruitment_post_description_not_blank" CHECK (btrim("description") <> ''),
  ADD CONSTRAINT "recruitment_post_slots" CHECK ("slots_total" >= 1 AND "slots_filled" BETWEEN 0 AND "slots_total"),
  ADD CONSTRAINT "recruitment_post_hours_range" CHECK (
    "min_hours_per_week" BETWEEN 0 AND 168 AND "max_hours_per_week" BETWEEN 0 AND 168
    AND "min_hours_per_week" <= "max_hours_per_week"),
  ADD CONSTRAINT "recruitment_post_filled_status" CHECK (
    ("status" <> 'FILLED' OR "slots_filled" = "slots_total")
    AND ("status" <> 'OPEN' OR "slots_filled" < "slots_total")),
  ADD CONSTRAINT "recruitment_post_moderation_reason_closed" CHECK (
    "moderation_closed_reason" IS NULL OR "status" = 'CLOSED');

ALTER TABLE "recruitment_post_skill"
  ADD CONSTRAINT "recruitment_post_skill_name_not_blank" CHECK (btrim("skill_name") <> '');

-- application
ALTER TABLE "application"
  ADD CONSTRAINT "application_closed_reason_iff_closed" CHECK (("status" = 'CLOSED') = ("closed_reason" IS NOT NULL)),
  ADD CONSTRAINT "application_resolved_iff_not_pending" CHECK (("status" = 'PENDING') = ("resolved_at" IS NULL)),
  ADD CONSTRAINT "application_resolved_after_created" CHECK ("resolved_at" IS NULL OR "resolved_at" >= "created_at");
