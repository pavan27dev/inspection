import {
  DIMENSION_FIELDS,
  MATERIAL_FIELDS,
  MAX_AREA_ROWS,
  MAX_SPACE_PICTURES,
  spaceDetailsSchema,
  totalAreaOf,
  type DetailField,
  type SpaceDetails,
  type SpaceDetailsRequest,
} from '@hi/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, ChevronDown, Plus, Ruler, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { AuthedImage } from '@/components/authed-image';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { http, type ApiError } from '@/lib/api-client';
import { prepareImage } from '@/lib/images';
import { offlineGet } from '@/lib/offline/outbox';
import { cn } from '@/lib/utils';

const detailsKey = (spaceId: string) => ['inspections', 'space-details', spaceId] as const;

function useSpaceDetails(spaceId: string) {
  return useQuery<SpaceDetails, ApiError>({
    queryKey: detailsKey(spaceId),
    // Readable without a connection once opened; saving needs one.
    queryFn: ({ signal }) => offlineGet<SpaceDetails>(`/inspection-spaces/${spaceId}/details`, undefined, signal),
    staleTime: 15_000,
  });
}

function useDetailsMutation<TInput>(spaceId: string, run: (input: TInput) => Promise<SpaceDetails>) {
  const queryClient = useQueryClient();
  return useMutation<SpaceDetails, ApiError, TInput>({
    mutationFn: run,
    onSuccess: (details) => queryClient.setQueryData(detailsKey(spaceId), details),
  });
}

interface AreaRow {
  length: string;
  width: string;
}
interface FormState {
  areas: AreaRow[];
  dimensions: Record<string, string>;
  materials: Record<string, string>;
  brands: Record<string, string>;
}
const toForm = (details: SpaceDetails): FormState => ({
  areas: details.areas.map((row) => ({ length: String(row.length), width: String(row.width) })),
  dimensions: { ...details.dimensions },
  materials: { ...details.materials },
  brands: { ...details.brands },
});

function FieldGroup({
  title,
  fields,
  values,
  editable,
  onChange,
}: {
  title: string;
  fields: DetailField[];
  values: Record<string, string>;
  editable: boolean;
  onChange: (key: string, value: string) => void;
}) {
  const id = useId();
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-ink">{title}</legend>
      <div className="mt-2 grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map((field) => (
          <div key={field.key}>
            <label htmlFor={`${id}-${field.key}`} className="block text-xs text-muted">
              {field.label}
            </label>
            {editable ? (
              <Input
                id={`${id}-${field.key}`}
                className="mt-1"
                maxLength={60}
                value={values[field.key] ?? ''}
                onChange={(event) => onChange(field.key, event.target.value)}
              />
            ) : (
              <p id={`${id}-${field.key}`} className="mt-0.5 text-sm text-ink">
                {values[field.key] || <span className="text-muted">Not recorded</span>}
              </p>
            )}
          </div>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The space itself, for the report: up to four general pictures, the floor area, key
 * dimensions, materials and brands. Folded away by default so the questions stay in reach.
 */
export function SpaceDetailsCard({ spaceId }: { spaceId: string }) {
  const id = useId();
  const { data: details } = useSpaceDetails(spaceId);
  const save = useDetailsMutation<SpaceDetailsRequest>(spaceId, async (input) =>
    (await http.put<SpaceDetails>(`/inspection-spaces/${spaceId}/details`, input)).data,
  );
  const addPicture = useDetailsMutation<Blob>(spaceId, async (blob) =>
    (await http.post<SpaceDetails>(`/inspection-spaces/${spaceId}/pictures`, blob, { headers: { 'Content-Type': blob.type || 'image/jpeg' }, timeout: 60_000 })).data,
  );
  const removePicture = useDetailsMutation<string>(spaceId, async (pictureId) => (await http.delete<SpaceDetails>(`/space-pictures/${pictureId}`)).data);
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // The form starts from what is saved, and follows it after each save.
  useEffect(() => {
    if (details) setForm(toForm(details));
  }, [details]);

  if (!details || !form) return null;
  const { editable } = details;

  const numbers = form.areas.map((row) => ({ length: Number(row.length), width: Number(row.width) }));
  const complete = numbers.every((row) => row.length > 0 && row.width > 0);
  const total = complete ? totalAreaOf(numbers) : null;
  const filled =
    details.pictures.length + details.areas.length + Object.keys(details.dimensions).length + Object.keys(details.materials).length + Object.keys(details.brands).length;

  const setGroup = (group: 'dimensions' | 'materials' | 'brands') => (key: string, value: string) => {
    setForm((current) => current && { ...current, [group]: { ...current[group], [key]: value } });
    setProblem(null);
  };
  const setArea = (index: number, patch: Partial<AreaRow>) => {
    setForm((current) => current && { ...current, areas: current.areas.map((row, at) => (at === index ? { ...row, ...patch } : row)) });
    setProblem(null);
  };

  async function handleSave() {
    if (!form) return;
    const parsed = spaceDetailsSchema.safeParse({ ...form, areas: numbers });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return setProblem(issue?.path[0] === 'areas' ? 'Enter a length and a width above 0 in every area row, or remove the row.' : (issue?.message ?? 'Check the details'));
    }
    try {
      await save.mutateAsync(parsed.data);
      toast.success('Space details saved');
    } catch (caught) {
      setProblem((caught as Error).message);
    }
  }

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])].slice(0, MAX_SPACE_PICTURES - details!.pictures.length);
    event.target.value = '';
    for (const file of files) {
      try {
        await addPicture.mutateAsync(await prepareImage(file));
      } catch (caught) {
        toast.error(`Picture not added: ${(caught as Error).message}`);
        return;
      }
    }
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="mt-4 rounded-card border border-line bg-surface">
      <h2 id={`${id}-heading`}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-center gap-3 rounded-card px-4 py-3.5 text-left sm:px-5"
        >
          <Ruler className="size-5 shrink-0 text-brand" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-ink">Space details</span>
            <span className="block text-sm text-muted">
              {filled === 0
                ? 'General pictures, area, dimensions, materials and brands for the report'
                : `${details.pictures.length} of ${MAX_SPACE_PICTURES} pictures${details.totalArea !== null ? `, ${details.totalArea.toFixed(2)} sq ft` : ''}`}
            </span>
          </span>
          <ChevronDown className={cn('size-5 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden="true" />
        </button>
      </h2>

      {open && (
        <div id={`${id}-body`} className="space-y-6 border-t border-line px-4 py-4 sm:px-5">
          <div>
            <p className="text-sm font-semibold text-ink">
              General pictures{' '}
              <span className="font-normal text-muted">
                ({details.pictures.length} of {MAX_SPACE_PICTURES})
              </span>
            </p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {details.pictures.map((picture, index) => (
                <li key={picture.id} className="relative size-20 overflow-hidden rounded-lg border border-line-strong">
                  <AuthedImage path={`/space-pictures/${picture.id}`} alt={`General picture ${index + 1}`} className="size-full object-cover" />
                  {editable && (
                    <button
                      type="button"
                      onClick={() => removePicture.mutate(picture.id, { onError: (error) => toast.error(`Picture not removed: ${error.message}`) })}
                      className="absolute top-0.5 right-0.5 rounded-full bg-ink/70 p-1 text-white"
                      aria-label={`Remove general picture ${index + 1}`}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
              {details.pictures.length === 0 && !editable && <li className="text-sm text-muted">None taken</li>}
            </ul>
            {editable && details.pictures.length < MAX_SPACE_PICTURES && (
              <>
                <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1} onChange={(event) => void handleFiles(event)} aria-label="General picture files" />
                <Button variant="secondary" size="sm" className="mt-2" onClick={() => fileRef.current?.click()} loading={addPicture.isPending}>
                  {!addPicture.isPending && <Camera className="size-4" aria-hidden="true" />}
                  Add pictures
                </Button>
              </>
            )}
          </div>

          <fieldset>
            <legend className="text-sm font-semibold text-ink">
              Area <span className="font-normal text-muted">(feet; one row for each rectangle of floor)</span>
            </legend>
            <ul className="mt-2 space-y-2">
              {form.areas.map((row, index) => (
                <li key={index} className="flex items-center gap-2">
                  {editable ? (
                    <>
                      <Input inputMode="decimal" className="tabular w-24" placeholder="Length" aria-label={`Length of row ${index + 1} in feet`} value={row.length} onChange={(event) => setArea(index, { length: event.target.value })} />
                      <span className="text-sm text-muted">x</span>
                      <Input inputMode="decimal" className="tabular w-24" placeholder="Width" aria-label={`Width of row ${index + 1} in feet`} value={row.width} onChange={(event) => setArea(index, { width: event.target.value })} />
                      <Button variant="ghost" size="sm" onClick={() => setForm({ ...form, areas: form.areas.filter((_, at) => at !== index) })} aria-label={`Remove area row ${index + 1}`}>
                        <X className="size-4" aria-hidden="true" />
                      </Button>
                    </>
                  ) : (
                    <span className="tabular text-sm text-ink">
                      {row.length} x {row.width} ft
                    </span>
                  )}
                </li>
              ))}
              {form.areas.length === 0 && !editable && <li className="text-sm text-muted">Not recorded</li>}
            </ul>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              {editable && form.areas.length < MAX_AREA_ROWS && (
                <Button variant="secondary" size="sm" onClick={() => setForm({ ...form, areas: [...form.areas, { length: '', width: '' }] })}>
                  <Plus className="size-4" aria-hidden="true" />
                  Add area row
                </Button>
              )}
              {total !== null && (
                <p className="tabular text-sm text-ink">
                  Total <span className="font-semibold">{total.toFixed(2)} sq ft</span>
                </p>
              )}
            </div>
          </fieldset>

          <FieldGroup title="Dimensions" fields={DIMENSION_FIELDS} values={form.dimensions} editable={editable} onChange={setGroup('dimensions')} />
          <FieldGroup title="Materials" fields={MATERIAL_FIELDS} values={form.materials} editable={editable} onChange={setGroup('materials')} />
          <FieldGroup title="Brands" fields={details.brandFields} values={form.brands} editable={editable} onChange={setGroup('brands')} />

          {editable && (
            <div>
              {problem && (
                <p className="mb-2 text-sm text-danger-strong" role="alert">
                  {problem}
                </p>
              )}
              <Button onClick={() => void handleSave()} loading={save.isPending}>
                Save space details
              </Button>
              <p className="mt-2 text-xs text-muted">Leave a field empty when it does not apply; the report prints NA. Pictures are saved as soon as they are added.</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
