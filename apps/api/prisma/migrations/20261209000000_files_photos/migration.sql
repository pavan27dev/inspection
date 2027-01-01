-- AlterTable
ALTER TABLE "b2c_bookings" ADD COLUMN     "floor_plan_file_id" UUID;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "logo_file_id" UUID;

-- CreateTable
CREATE TABLE "stored_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "storage_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_photos" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "space_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "client_id" UUID,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_storage_key_key" ON "stored_files"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_photos_file_id_key" ON "inspection_photos"("file_id");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_photos_client_id_key" ON "inspection_photos"("client_id");

-- CreateIndex
CREATE INDEX "inspection_photos_space_id_question_id_idx" ON "inspection_photos"("space_id", "question_id");

-- CreateIndex
CREATE UNIQUE INDEX "b2c_bookings_floor_plan_file_id_key" ON "b2c_bookings"("floor_plan_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_logo_file_id_key" ON "projects"("logo_file_id");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_logo_file_id_fkey" FOREIGN KEY ("logo_file_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "b2c_bookings" ADD CONSTRAINT "b2c_bookings_floor_plan_file_id_fkey" FOREIGN KEY ("floor_plan_file_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "inspection_spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "checklist_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
