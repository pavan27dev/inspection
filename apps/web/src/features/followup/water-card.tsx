import type { WaterReadingView } from '@hi/contracts';
import { Camera, Droplets } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { AuthedImage } from '@/components/authed-image';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { FieldError, Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { prepareImage } from '@/lib/images';
import { useRemoveWaterImage, useSetWaterImage, useSetWaterValue, useWater, waterImagePath } from './followup-api';

/** A reading as people write it: no trailing zeros, nothing when empty. */
const shown = (value: number | null) => (value === null ? '' : String(value));

function ReadingRow({ inspectionId, reading, editable }: { inspectionId: string; reading: WaterReadingView; editable: boolean }) {
  const id = useId();
  const setValue = useSetWaterValue(inspectionId);
  const setImage = useSetWaterImage(inspectionId);
  const removeImage = useRemoveWaterImage(inspectionId);
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(shown(reading.value));
  const [problem, setProblem] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);

  useEffect(() => setText(shown(reading.value)), [reading.value]);

  async function save() {
    const trimmed = text.trim();
    const value = trimmed === '' ? null : Number(trimmed);
    if (value !== null && !Number.isFinite(value)) return setProblem('Enter a number');
    if (value === reading.value) return setProblem(null);
    try {
      await setValue.mutateAsync({ parameter: reading.parameter, value });
      setProblem(null);
    } catch (caught) {
      const error = caught as ApiError;
      setProblem(error.details?.[0]?.message ?? error.message);
    }
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      await setImage.mutateAsync({ parameter: reading.parameter, blob: await prepareImage(file) });
      toast.success(`${reading.label} picture saved`);
    } catch (caught) {
      toast.error(`Picture not saved: ${(caught as Error).message}`);
    }
  }

  async function handleRemove() {
    try {
      await removeImage.mutateAsync(reading.parameter);
      setViewing(false);
    } catch (caught) {
      toast.error(`Picture not removed: ${(caught as Error).message}`);
    }
  }

  const path = reading.image ? waterImagePath(inspectionId, reading.parameter, reading.image.uploadedAt) : null;
  const name = `${reading.label}${reading.unit ? ` (${reading.unit})` : ''}`;

  return (
    <li className="grid grid-cols-[1fr_auto] items-start gap-x-4 gap-y-2 px-5 py-4 sm:grid-cols-[10rem_12rem_1fr] sm:items-center">
      {editable ? (
        <label htmlFor={`${id}-value`} className="col-span-2 text-sm font-medium text-ink sm:col-span-1">
          {name}
        </label>
      ) : (
        <p className="col-span-2 text-sm font-medium text-ink sm:col-span-1">{reading.label}</p>
      )}
      <div>
        {editable ? (
          <>
            <Input
              id={`${id}-value`}
              inputMode="decimal"
              value={text}
              placeholder="Value"
              invalid={problem !== null}
              aria-describedby={problem ? `${id}-problem` : undefined}
              onChange={(event) => setText(event.target.value)}
              onBlur={() => void save()}
              className="tabular"
            />
            {problem && <FieldError id={`${id}-problem`} message={problem} />}
          </>
        ) : (
          <p className="tabular text-sm text-ink">
            {reading.value === null ? <span className="text-muted">Not recorded</span> : `${reading.value}${reading.unit ? ` ${reading.unit}` : ''}`}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 sm:justify-end">
        {path && (
          <button
            type="button"
            onClick={() => setViewing(true)}
            className="block size-11 shrink-0 overflow-hidden rounded-lg border border-line-strong"
            aria-label={`Open the ${reading.label} picture`}
          >
            <AuthedImage path={path} alt="" className="size-full object-cover" />
          </button>
        )}
        {editable && (
          <>
            <input ref={fileRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} onChange={(event) => void handleFile(event)} aria-label={`${reading.label} picture file`} />
            <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()} loading={setImage.isPending}>
              {!setImage.isPending && <Camera className="size-4" aria-hidden="true" />}
              {path ? 'Replace' : 'Add picture'}
              <span className="sr-only"> for {reading.label}</span>
            </Button>
          </>
        )}
        {!editable && !path && <span className="text-sm text-muted">No picture</span>}
      </div>

      <Dialog open={viewing} onClose={() => setViewing(false)} title={`${name} reading`} className="max-w-2xl">
        {path && <AuthedImage path={path} alt={`Picture of the ${reading.label} reading`} className="max-h-[70vh] w-full rounded-lg object-contain" />}
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          {editable ? (
            <Button variant="ghost" className="text-danger-strong" onClick={() => void handleRemove()} loading={removeImage.isPending}>
              Remove picture
            </Button>
          ) : (
            <span />
          )}
          <Button variant="secondary" onClick={() => setViewing(false)}>
            Close
          </Button>
        </div>
      </Dialog>
    </li>
  );
}

/**
 * Water quality: for each reading a value and a picture of the meter or test kit.
 * Readings are shown as recorded, with no limits and no pass or fail.
 */
export function WaterCard({ inspectionId }: { inspectionId: string }) {
  const id = useId();
  const { data: water, error, isPending } = useWater(inspectionId);

  if (isPending) {
    return (
      <Card className="space-y-3 p-5" role="status" aria-label="Loading water quality">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
      </Card>
    );
  }
  if (!water) return <ErrorNotice title="Water quality could not be loaded" message={error?.message ?? 'Try again in a moment.'} />;

  const recorded = water.readings.filter((reading) => reading.value !== null || reading.image).length;
  return (
    <Card aria-labelledby={`${id}-heading`}>
      <CardHeader
        headingId={`${id}-heading`}
        title="Water quality"
        description={
          water.editable
            ? 'Enter each reading and add a picture of the meter or test kit. Leave out any reading you did not take.'
            : `${recorded} of ${water.readings.length} readings recorded. Readings are shown as taken; they do not change the star rating.`
        }
        action={<Droplets className="size-5 text-brand" aria-hidden="true" />}
      />
      <ul className="mt-3 divide-y divide-line border-t border-line">
        {water.readings.map((reading) => (
          <ReadingRow key={reading.parameter} inspectionId={inspectionId} reading={reading} editable={water.editable} />
        ))}
      </ul>
    </Card>
  );
}
