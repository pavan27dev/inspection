-- CreateEnum
CREATE TYPE "checklist_status" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateEnum
CREATE TYPE "question_severity" AS ENUM ('SIGNIFICANT', 'MODERATE', 'AESTHETIC');

-- CreateEnum
CREATE TYPE "answer_choice" AS ENUM ('SATISFACTORY', 'DEFECT', 'OTHERS', 'NOT_APPLICABLE');

-- AlterTable
ALTER TABLE "inspections" ADD COLUMN     "checklist_version_id" UUID,
ADD COLUMN     "return_note" TEXT,
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(3),
ADD COLUMN     "reviewed_by_id" UUID;

-- CreateTable
CREATE TABLE "checklist_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version_no" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "source_sha256" TEXT NOT NULL,
    "status" "checklist_status" NOT NULL DEFAULT 'DRAFT',
    "rules" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checklist_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "source_sheet" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "question_count" INTEGER NOT NULL,

    CONSTRAINT "checklist_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_questions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "template_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "source_no" INTEGER NOT NULL,
    "parameter" TEXT NOT NULL,
    "defect_category" TEXT,
    "text" TEXT NOT NULL,
    "severity" "question_severity" NOT NULL,
    "weight" DECIMAL(4,2) NOT NULL,
    "levels" JSONB NOT NULL,
    "level_count" INTEGER NOT NULL,

    CONSTRAINT "checklist_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_spaces" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "inspection_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "question_count" INTEGER NOT NULL,
    "answered_count" INTEGER NOT NULL DEFAULT 0,
    "defect_count" INTEGER NOT NULL DEFAULT 0,
    "actual_score" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "max_score" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "rating" DECIMAL(8,6),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inspection_spaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_answers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "space_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "choice" "answer_choice" NOT NULL,
    "defect_level" INTEGER,
    "remarks" TEXT,
    "score" DECIMAL(8,6),
    "max_score" DECIMAL(4,2),
    "answered_by_id" UUID,
    "answered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inspection_answers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "checklist_versions_version_no_key" ON "checklist_versions"("version_no");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_versions_source_sha256_key" ON "checklist_versions"("source_sha256");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_templates_version_id_key_key" ON "checklist_templates"("version_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_questions_template_id_sort_order_key" ON "checklist_questions"("template_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_spaces_inspection_id_name_key" ON "inspection_spaces"("inspection_id", "name");

-- CreateIndex
CREATE INDEX "inspection_answers_question_id_idx" ON "inspection_answers"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_answers_space_id_question_id_key" ON "inspection_answers"("space_id", "question_id");

-- CreateIndex
CREATE INDEX "inspections_checklist_version_id_idx" ON "inspections"("checklist_version_id");

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_checklist_version_id_fkey" FOREIGN KEY ("checklist_version_id") REFERENCES "checklist_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "checklist_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_questions" ADD CONSTRAINT "checklist_questions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "checklist_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_spaces" ADD CONSTRAINT "inspection_spaces_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_spaces" ADD CONSTRAINT "inspection_spaces_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "checklist_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "inspection_spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "checklist_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_answered_by_id_fkey" FOREIGN KEY ("answered_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Rules that schema.prisma cannot express. Keep these when regenerating.
-- ---------------------------------------------------------------------------

-- A defect has a level; no other answer does.
ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_defect_level_chk"
  CHECK (("choice" = 'DEFECT') = ("defect_level" IS NOT NULL AND "defect_level" >= 1));

-- Space ratings stay within the star scale.
ALTER TABLE "inspection_spaces" ADD CONSTRAINT "inspection_spaces_rating_range_chk"
  CHECK ("rating" IS NULL OR ("rating" >= 0 AND "rating" <= 5));

-- Only one checklist version is in use at a time.
CREATE UNIQUE INDEX "checklist_versions_one_published" ON "checklist_versions"("status") WHERE "status" = 'PUBLISHED';
