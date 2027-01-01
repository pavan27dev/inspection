-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "entity_type" TEXT,
    "entity_id" TEXT,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Rules that schema.prisma cannot express. Keep these when regenerating.
-- ---------------------------------------------------------------------------

-- Source of PRJ-0001, PRJ-0002 ... project codes.
CREATE SEQUENCE "project_code_seq" AS BIGINT START WITH 1 INCREMENT BY 1 NO CYCLE;

-- Source of B2B-000001 ... inspection codes for project units.
CREATE SEQUENCE "b2b_inspection_code_seq" AS BIGINT START WITH 1 INCREMENT BY 1 NO CYCLE;

-- Databases that already hold projects or unit inspections continue after their highest number.
SELECT setval('project_code_seq', GREATEST(
  (SELECT COALESCE(MAX(NULLIF(regexp_replace("code", '\D', '', 'g'), '')::bigint), 0) FROM "projects" WHERE "code" ~ '^PRJ-\d+$'), 0) + 1, false);
SELECT setval('b2b_inspection_code_seq', GREATEST(
  (SELECT COALESCE(MAX(NULLIF(regexp_replace("code", '\D', '', 'g'), '')::bigint), 0) FROM "inspections" WHERE "code" ~ '^B2B-\d+$'), 0) + 1, false);
