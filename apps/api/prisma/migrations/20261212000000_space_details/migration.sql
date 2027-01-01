-- AlterTable
ALTER TABLE "inspection_spaces" ADD COLUMN     "details" JSONB;

-- CreateTable
CREATE TABLE "space_pictures" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "space_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "space_pictures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "space_pictures_file_id_key" ON "space_pictures"("file_id");

-- CreateIndex
CREATE INDEX "space_pictures_space_id_created_at_idx" ON "space_pictures"("space_id", "created_at");

-- AddForeignKey
ALTER TABLE "space_pictures" ADD CONSTRAINT "space_pictures_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "inspection_spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_pictures" ADD CONSTRAINT "space_pictures_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_pictures" ADD CONSTRAINT "space_pictures_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
