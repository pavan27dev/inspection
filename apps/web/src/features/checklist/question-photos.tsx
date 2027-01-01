import { MAX_PHOTOS_PER_QUESTION, type PhotoView, type PreviousAnswer } from '@hi/contracts';
import { Camera, CloudOff, ImagePlus, Trash2 } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent } from 'react';
import { AuthedImage } from '@/components/authed-image';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { prepareImage } from '@/lib/images';
import { PENDING_PHOTO_PREFIX } from '@/lib/offline/outbox';
import { cn } from '@/lib/utils';
import { AiSuggestion } from './ai-suggestion';
import { useRemovePhoto, useUploadPhoto } from './checklist-api';

interface QuestionPhotosProps {
  spaceId: string;
  inspectionId: string;
  questionId: string;
  questionNo: number;
  /** The question's defect descriptions, for editing an AI suggestion. */
  levels: string[];
  photos: PhotoView[];
  editable: boolean;
}

const isPending = (photo: PhotoView) => photo.id.startsWith(PENDING_PHOTO_PREFIX);

/** Photos on one question: thumbnails, a full view, and for the engineer the camera and the gallery. */
export function QuestionPhotos({ spaceId, inspectionId, questionId, questionNo, levels, photos, editable }: QuestionPhotosProps) {
  const id = useId();
  const upload = useUploadPhoto(spaceId, inspectionId);
  const remove = useRemovePhoto(spaceId);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [viewing, setViewing] = useState<PhotoView | null>(null);
  const [busy, setBusy] = useState(0);

  if (!editable && photos.length === 0) return null;
  const room = MAX_PHOTOS_PER_QUESTION - photos.length;

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])].slice(0, room);
    event.target.value = '';
    for (const file of files) {
      setBusy((count) => count + 1);
      try {
        const outcome = await upload.mutateAsync({ questionId, blob: await prepareImage(file) });
        if (outcome.queued) toast.success('Photo kept on this phone. It uploads when you are back online.');
      } catch (caught) {
        toast.error(`Photo not saved: ${(caught as Error).message}`);
      } finally {
        setBusy((count) => count - 1);
      }
    }
  }

  async function handleRemove(photo: PhotoView) {
    try {
      await remove.mutateAsync({ questionId, photoId: photo.id });
      setViewing(null);
    } catch (caught) {
      toast.error(`Photo not removed: ${(caught as Error).message}`);
    }
  }

  return (
    <div className="mt-3">
      {photos.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={`Photos for question ${questionNo}`}>
          {photos.map((photo, index) => (
            <li key={photo.id}>
              <button
                type="button"
                onClick={() => setViewing(photo)}
                className="relative block size-16 overflow-hidden rounded-lg border border-line-strong"
                aria-label={`Open photo ${index + 1} of question ${questionNo}${isPending(photo) ? ', waiting to upload' : ''}`}
              >
                <AuthedImage path={`/inspection-photos/${photo.id}`} alt="" className="size-full object-cover" />
                {isPending(photo) && (
                  <span className="absolute inset-x-0 bottom-0 flex justify-center bg-ink/70 py-0.5 text-white">
                    <CloudOff className="size-3.5" aria-hidden="true" />
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {editable && (
        <div className={cn('flex flex-wrap items-center gap-2', photos.length > 0 && 'mt-2')}>
          {/* Two inputs because "capture" opens the camera directly, which is what an engineer wants most. */}
          <input ref={cameraRef} id={`${id}-camera`} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} onChange={(event) => void handleFiles(event)} />
          <input ref={galleryRef} id={`${id}-gallery`} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" tabIndex={-1} onChange={(event) => void handleFiles(event)} />
          <Button variant="secondary" size="sm" onClick={() => cameraRef.current?.click()} disabled={room <= 0} loading={busy > 0}>
            {busy === 0 && <Camera className="size-4" aria-hidden="true" />}
            Take photo<span className="sr-only"> for question {questionNo}</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => galleryRef.current?.click()} disabled={room <= 0 || busy > 0}>
            <ImagePlus className="size-4" aria-hidden="true" />
            Gallery<span className="sr-only"> photo for question {questionNo}</span>
          </Button>
          {room <= 0 && <span className="text-xs text-muted">{MAX_PHOTOS_PER_QUESTION} photos is the most for one question.</span>}
        </div>
      )}

      <AiSuggestion spaceId={spaceId} inspectionId={inspectionId} question={{ id: questionId, no: questionNo, levels }} photos={photos} editable={editable} />

      <Dialog open={viewing !== null} onClose={() => setViewing(null)} title={`Photo, question ${questionNo}`} className="max-w-2xl">
        {viewing && (
          <>
            <AuthedImage path={`/inspection-photos/${viewing.id}`} alt={`Photo for question ${questionNo}`} className="max-h-[70vh] w-full rounded-lg object-contain" />
            {isPending(viewing) && <p className="mt-3 text-sm text-muted">Kept on this phone. It uploads when you are back online.</p>}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              {editable ? (
                <Button variant="ghost" className="text-danger-strong" onClick={() => void handleRemove(viewing)} loading={remove.isPending}>
                  {!remove.isPending && <Trash2 className="size-4" aria-hidden="true" />}
                  Remove photo
                </Button>
              ) : (
                <span />
              )}
              <Button variant="secondary" onClick={() => setViewing(null)}>
                Close
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </div>
  );
}

/** In a re-inspection: the defect recorded for this question last time, with its photos, to check again. */
export function PreviousFinding({ previous, questionNo }: { previous: PreviousAnswer; questionNo: number }) {
  const [viewing, setViewing] = useState<PhotoView | null>(null);
  return (
    <div className="mt-3 rounded-lg border border-violet/30 bg-violet-tint px-3 py-2.5 text-sm" role="note" aria-label={`Last inspection, question ${questionNo}`}>
      <p className="text-xs font-medium text-violet-strong">Last inspection</p>
      <p className="mt-0.5 text-ink">{previous.label}</p>
      {previous.remarks && <p className="text-ink-soft">{previous.remarks}</p>}
      {previous.photos.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {previous.photos.map((photo, index) => (
            <li key={photo.id}>
              <button
                type="button"
                onClick={() => setViewing(photo)}
                className="block size-14 overflow-hidden rounded-lg border border-line-strong"
                aria-label={`Open photo ${index + 1} from the last inspection, question ${questionNo}`}
              >
                <AuthedImage path={`/inspection-photos/${photo.id}`} alt="" className="size-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={viewing !== null} onClose={() => setViewing(null)} title={`Last inspection, question ${questionNo}`} className="max-w-2xl">
        {viewing && <AuthedImage path={`/inspection-photos/${viewing.id}`} alt={`Photo from the last inspection for question ${questionNo}`} className="max-h-[70vh] w-full rounded-lg object-contain" />}
        <div className="mt-4 flex justify-end">
          <Button variant="secondary" onClick={() => setViewing(null)}>
            Close
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
