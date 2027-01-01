import { FLOOR_PLAN_TYPES, type UploadedFileInfo } from '@hi/contracts';
import { FileText, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { http } from '@/lib/api-client';
import { openBlob } from '@/lib/images';
import { useRemoveFloorPlan, useSetFloorPlan } from './bookings-api';

const KIND: Record<string, string> = { 'application/pdf': 'PDF', 'image/jpeg': 'JPEG image', 'image/png': 'PNG image', 'image/webp': 'WebP image' };
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

interface FloorPlanProps {
  bookingId: string;
  floorPlan: UploadedFileInfo | null;
  /** Managers upload, replace and remove; an engineer only views. */
  canManage: boolean;
}

export function FloorPlan({ bookingId, floorPlan, canManage }: FloorPlanProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const upload = useSetFloorPlan(bookingId);
  const remove = useRemoveFloorPlan(bookingId);
  const [opening, setOpening] = useState(false);

  async function view() {
    setOpening(true);
    try {
      const { data } = await http.get<Blob>(`/b2c/bookings/${bookingId}/floor-plan`, { responseType: 'blob', timeout: 60_000 });
      openBlob(data);
    } catch (caught) {
      toast.error(`The floor plan could not be opened: ${(caught as Error).message}`);
    } finally {
      setOpening(false);
    }
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!(FLOOR_PLAN_TYPES as readonly string[]).includes(file.type)) {
      toast.error('Choose a PDF, JPEG, PNG or WebP file.');
      return;
    }
    try {
      await upload.mutateAsync(file);
      toast.success('Floor plan saved');
    } catch (caught) {
      toast.error(`Floor plan not saved: ${(caught as Error).message}`);
    }
  }

  async function handleRemove() {
    try {
      await remove.mutateAsync();
      toast.success('Floor plan removed');
    } catch (caught) {
      toast.error(`Floor plan not removed: ${(caught as Error).message}`);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {floorPlan ? (
        <Button variant="secondary" size="sm" onClick={() => void view()} loading={opening}>
          {!opening && <FileText className="size-4" aria-hidden="true" />}
          View floor plan
          <span className="font-normal text-muted">
            {KIND[floorPlan.contentType] ?? 'file'}, {size(floorPlan.sizeBytes)}
          </span>
        </Button>
      ) : (
        <span className="text-muted">Not uploaded</span>
      )}
      {canManage && (
        <>
          <input ref={inputRef} type="file" accept={FLOOR_PLAN_TYPES.join(',')} className="sr-only" tabIndex={-1} onChange={(event) => void handleFile(event)} aria-label="Floor plan file" />
          <Button variant="ghost" size="sm" onClick={() => inputRef.current?.click()} loading={upload.isPending}>
            {!upload.isPending && <Upload className="size-4" aria-hidden="true" />}
            {floorPlan ? 'Replace' : 'Upload floor plan'}
          </Button>
          {floorPlan && (
            <Button variant="ghost" size="sm" className="text-danger-strong" onClick={() => void handleRemove()} loading={remove.isPending}>
              Remove
            </Button>
          )}
        </>
      )}
    </div>
  );
}
