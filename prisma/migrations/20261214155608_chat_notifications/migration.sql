-- CreateEnum
CREATE TYPE "chat_request_decision" AS ENUM ('ACCEPT', 'IGNORE', 'BLOCK');

-- CreateEnum
CREATE TYPE "conversation_kind" AS ENUM ('DIRECT', 'TEAM');

-- CreateEnum
CREATE TYPE "notification_type" AS ENUM ('APPLICATION_SUBMITTED', 'APPLICATION_ACCEPTED', 'APPLICATION_REJECTED', 'APPLICATION_WITHDRAWN', 'APPLICATION_CLOSED', 'COMPETITION_VERIFIED', 'COMPETITION_REJECTED', 'COMPETITION_MERGED', 'CHAT_REQUEST_RECEIVED', 'CHAT_REQUEST_ACCEPTED', 'MESSAGE_RECEIVED');

-- CreateEnum
CREATE TYPE "idempotency_result_kind" AS ENUM ('CV_DOCUMENT', 'RECRUITMENT_POST', 'APPLICATION', 'CHAT_REQUEST', 'MESSAGE');

-- CreateTable
CREATE TABLE "chat_request" (
    "request_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sender_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "recruitment_post_id" UUID,
    "opening_text" VARCHAR(2000) NOT NULL,
    "decision" "chat_request_decision",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),

    CONSTRAINT "chat_request_pkey" PRIMARY KEY ("request_id")
);

-- CreateTable
CREATE TABLE "conversation" (
    "conversation_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" "conversation_kind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversation_pkey" PRIMARY KEY ("conversation_id")
);

-- CreateTable
CREATE TABLE "team_conversation" (
    "conversation_id" UUID NOT NULL,
    "kind" "conversation_kind" NOT NULL DEFAULT 'TEAM',
    "team_id" UUID NOT NULL,

    CONSTRAINT "team_conversation_pkey" PRIMARY KEY ("conversation_id")
);

-- CreateTable
CREATE TABLE "direct_conversation" (
    "conversation_id" UUID NOT NULL,
    "kind" "conversation_kind" NOT NULL DEFAULT 'DIRECT',
    "request_id" UUID NOT NULL,

    CONSTRAINT "direct_conversation_pkey" PRIMARY KEY ("conversation_id")
);

-- CreateTable
CREATE TABLE "message" (
    "message_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "conversation_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "text" VARCHAR(2000) NOT NULL,
    "opening_request_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_pkey" PRIMARY KEY ("message_id")
);

-- CreateTable
CREATE TABLE "notification" (
    "notification_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recipient_id" UUID NOT NULL,
    "actor_id" UUID,
    "type" "notification_type" NOT NULL,
    "application_id" UUID,
    "chat_request_id" UUID,
    "message_id" UUID,
    "recruitment_post_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(3),

    CONSTRAINT "notification_pkey" PRIMARY KEY ("notification_id")
);

-- CreateTable
CREATE TABLE "idempotency_record" (
    "user_id" UUID NOT NULL,
    "method" VARCHAR(10) NOT NULL,
    "request_path" VARCHAR(512) NOT NULL,
    "idempotency_key" UUID NOT NULL,
    "request_hash" VARCHAR(128) NOT NULL,
    "result_kind" "idempotency_result_kind" NOT NULL,
    "result_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "idempotency_record_pkey" PRIMARY KEY ("user_id","method","request_path","idempotency_key")
);

-- CreateIndex
CREATE INDEX "chat_request_sender_id_recipient_id_decided_at_idx" ON "chat_request"("sender_id", "recipient_id", "decided_at");

-- CreateIndex
CREATE INDEX "chat_request_recipient_id_created_at_idx" ON "chat_request"("recipient_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_conversation_id_kind_key" ON "conversation"("conversation_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "team_conversation_team_id_key" ON "team_conversation"("team_id");

-- CreateIndex
CREATE UNIQUE INDEX "team_conversation_conversation_id_kind_key" ON "team_conversation"("conversation_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "direct_conversation_request_id_key" ON "direct_conversation"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "direct_conversation_conversation_id_kind_key" ON "direct_conversation"("conversation_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "message_opening_request_id_key" ON "message"("opening_request_id");

-- CreateIndex
CREATE INDEX "message_conversation_id_created_at_message_id_idx" ON "message"("conversation_id", "created_at" DESC, "message_id" DESC);

-- CreateIndex
CREATE INDEX "notification_recipient_id_created_at_notification_id_idx" ON "notification"("recipient_id", "created_at" DESC, "notification_id" DESC);

-- CreateIndex
CREATE INDEX "idempotency_record_expires_at_idx" ON "idempotency_record"("expires_at");

-- AddForeignKey
ALTER TABLE "chat_request" ADD CONSTRAINT "chat_request_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "user_profile"("user_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_request" ADD CONSTRAINT "chat_request_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "user_profile"("user_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_request" ADD CONSTRAINT "chat_request_recruitment_post_id_fkey" FOREIGN KEY ("recruitment_post_id") REFERENCES "recruitment_post"("post_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_conversation" ADD CONSTRAINT "team_conversation_conversation_id_kind_fkey" FOREIGN KEY ("conversation_id", "kind") REFERENCES "conversation"("conversation_id", "kind") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_conversation" ADD CONSTRAINT "team_conversation_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "team"("team_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_conversation" ADD CONSTRAINT "direct_conversation_conversation_id_kind_fkey" FOREIGN KEY ("conversation_id", "kind") REFERENCES "conversation"("conversation_id", "kind") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_conversation" ADD CONSTRAINT "direct_conversation_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "chat_request"("request_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message" ADD CONSTRAINT "message_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversation"("conversation_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message" ADD CONSTRAINT "message_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "user_profile"("user_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message" ADD CONSTRAINT "message_opening_request_id_fkey" FOREIGN KEY ("opening_request_id") REFERENCES "chat_request"("request_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "user_profile"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "user_profile"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "application"("application_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_chat_request_id_fkey" FOREIGN KEY ("chat_request_id") REFERENCES "chat_request"("request_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "message"("message_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_recruitment_post_id_fkey" FOREIGN KEY ("recruitment_post_id") REFERENCES "recruitment_post"("post_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ═══════════════════════════════════════════════════════════════════════════
-- Ràng buộc viết tay
-- Prisma không biểu diễn CHECK, partial unique index và index theo biểu thức trong schema.
-- Phần này giữ các quy tắc chat, thông báo và chống lặp của EERD và MVP-CONTRACT ở mức database.
-- ═══════════════════════════════════════════════════════════════════════════

-- chat_request
ALTER TABLE "chat_request"
  ADD CONSTRAINT "chat_request_not_self" CHECK ("sender_id" <> "recipient_id"),
  ADD CONSTRAINT "chat_request_opening_text_not_blank" CHECK (btrim("opening_text") <> ''),
  ADD CONSTRAINT "chat_request_decided_iff_decision" CHECK (("decision" IS NULL) = ("decided_at" IS NULL)),
  ADD CONSTRAINT "chat_request_decided_after_created" CHECK ("decided_at" IS NULL OR "decided_at" >= "created_at");

-- Mỗi cặp hồ sơ (không phân biệt chiều) có tối đa một yêu cầu chưa bị IGNORE: đang chờ, đã chấp nhận hoặc đã chặn.
-- Vì vậy A→B và B→A không cùng chờ, cặp đã có chat 1–1 không mở yêu cầu mới, và BLOCK chặn cả hai chiều.
-- IGNORE ra khỏi index để người gửi có thể gửi lại sau 24 giờ (thời hạn kiểm tra trong service).
CREATE UNIQUE INDEX "chat_request_one_open_per_pair" ON "chat_request"
  (LEAST("sender_id", "recipient_id"), GREATEST("sender_id", "recipient_id"))
  WHERE "decision" IS DISTINCT FROM 'IGNORE';

-- Subtype của conversation: cột kind cố định, cùng FK ghép (conversation_id, kind).
ALTER TABLE "team_conversation"
  ADD CONSTRAINT "team_conversation_kind_team" CHECK ("kind" = 'TEAM');
ALTER TABLE "direct_conversation"
  ADD CONSTRAINT "direct_conversation_kind_direct" CHECK ("kind" = 'DIRECT');

-- message
ALTER TABLE "message"
  ADD CONSTRAINT "message_text_not_blank" CHECK (btrim("text") <> '');

-- notification: đúng một nguồn và nguồn khớp loại.
ALTER TABLE "notification"
  ADD CONSTRAINT "notification_source_matches_type" CHECK (
    num_nonnulls("application_id", "chat_request_id", "message_id", "recruitment_post_id") = 1
    AND CASE
      WHEN "type" IN ('APPLICATION_SUBMITTED', 'APPLICATION_ACCEPTED', 'APPLICATION_REJECTED',
                      'APPLICATION_WITHDRAWN', 'APPLICATION_CLOSED') THEN "application_id" IS NOT NULL
      WHEN "type" IN ('CHAT_REQUEST_RECEIVED', 'CHAT_REQUEST_ACCEPTED') THEN "chat_request_id" IS NOT NULL
      WHEN "type" = 'MESSAGE_RECEIVED' THEN "message_id" IS NOT NULL
      ELSE "recruitment_post_id" IS NOT NULL
    END),
  ADD CONSTRAINT "notification_read_after_created" CHECK ("read_at" IS NULL OR "read_at" >= "created_at");

-- Chống thông báo trùng theo người nhận + loại sự kiện + bản ghi nguồn.
-- Ghi bằng INSERT ... ON CONFLICT DO NOTHING để lần ghi lặp không tạo bản thứ hai.
CREATE UNIQUE INDEX "notification_one_per_event" ON "notification"
  ("recipient_id", "type", "application_id", "chat_request_id", "message_id", "recruitment_post_id") NULLS NOT DISTINCT;

-- Đếm thông báo chưa đọc (unreadCount).
CREATE INDEX "notification_unread" ON "notification" ("recipient_id") WHERE "read_at" IS NULL;

-- idempotency_record
ALTER TABLE "idempotency_record"
  ADD CONSTRAINT "idempotency_record_method" CHECK ("method" IN ('POST', 'PUT', 'PATCH', 'DELETE')),
  ADD CONSTRAINT "idempotency_record_path" CHECK ("request_path" LIKE '/%'),
  ADD CONSTRAINT "idempotency_record_hash_not_blank" CHECK (btrim("request_hash") <> ''),
  ADD CONSTRAINT "idempotency_record_expires_after_created" CHECK ("expires_at" > "created_at");
