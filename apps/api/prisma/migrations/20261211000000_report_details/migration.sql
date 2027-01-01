-- AlterTable
ALTER TABLE "inspection_reports" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "page_count" INTEGER,
ADD COLUMN     "pdf_size_bytes" INTEGER;

-- CreateIndex
CREATE INDEX "inspection_reports_status_created_at_idx" ON "inspection_reports"("status", "created_at");
