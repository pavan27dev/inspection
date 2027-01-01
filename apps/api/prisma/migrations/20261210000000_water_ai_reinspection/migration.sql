-- CreateEnum
CREATE TYPE "water_parameter" AS ENUM ('PH', 'TDS', 'HARDNESS', 'CHLORINE');

-- CreateEnum
CREATE TYPE "ai_confidence" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "ai_decision" AS ENUM ('PENDING', 'ACCEPTED', 'EDITED', 'REJECTED');

-- AlterTable
ALTER TABLE "inspections" ADD COLUMN     "request_note" TEXT;

-- CreateTable
CREATE TABLE "water_readings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "inspection_id" UUID NOT NULL,
    "parameter" "water_parameter" NOT NULL,
    "value" DECIMAL(10,3),
    "image_file_id" UUID,
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "water_readings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_suggestions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "photo_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "suggested_choice" "answer_choice",
    "suggested_level" INTEGER,
    "description" TEXT NOT NULL,
    "confidence" "ai_confidence" NOT NULL,
    "image_note" TEXT,
    "decision" "ai_decision" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "water_readings_image_file_id_key" ON "water_readings"("image_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "water_readings_inspection_id_parameter_key" ON "water_readings"("inspection_id", "parameter");

-- CreateIndex
CREATE INDEX "ai_suggestions_photo_id_created_at_idx" ON "ai_suggestions"("photo_id", "created_at");

-- AddForeignKey
ALTER TABLE "water_readings" ADD CONSTRAINT "water_readings_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "water_readings" ADD CONSTRAINT "water_readings_image_file_id_fkey" FOREIGN KEY ("image_file_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "water_readings" ADD CONSTRAINT "water_readings_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_photo_id_fkey" FOREIGN KEY ("photo_id") REFERENCES "inspection_photos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Outside schema.prisma: rules Prisma cannot express.
-- A suggested defect has a level and nothing else does; a decision has a time and the pending state does not.
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_level_chk"
  CHECK (CASE WHEN "suggested_choice" = 'DEFECT' THEN "suggested_level" IS NOT NULL ELSE "suggested_level" IS NULL END);
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_decision_chk"
  CHECK (("decision" = 'PENDING') = ("decided_at" IS NULL));
ALTER TABLE "water_readings" ADD CONSTRAINT "water_readings_value_chk"
  CHECK ("value" IS NULL OR "value" >= 0);
