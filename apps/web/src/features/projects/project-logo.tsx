import { PHOTO_TYPES, type ProjectDetail } from '@hi/contracts';
import { Building2, Upload } from 'lucide-react';
import { useRef, type ChangeEvent } from 'react';
import { AuthedImage } from '@/components/authed-image';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { prepareImage } from '@/lib/images';
import { cn } from '@/lib/utils';
import { useRemoveProjectLogo, useSetProjectLogo } from './projects-api';

/** The project's logo, or a neutral mark when it has none. */
export function ProjectLogo({ project, className }: { project: ProjectDetail; className?: string }) {
  if (!project.logoUpdatedAt) {
    return (
      <span className={cn('flex shrink-0 items-center justify-center rounded-lg bg-brand-tint text-brand-strong', className)} aria-hidden="true">
        <Building2 className="size-1/2" />
      </span>
    );
  }
  return (
    <AuthedImage
      // The address changes with the image, so a replaced logo is fetched again.
      path={`/b2b/projects/${project.id}/logo?v=${encodeURIComponent(project.logoUpdatedAt)}`}
      alt={`${project.name} logo`}
      className={cn('shrink-0 rounded-lg border border-line bg-surface object-contain', className)}
    />
  );
}

/** Upload, replace and remove controls, for whoever may manage the project. */
export function ProjectLogoControls({ project }: { project: ProjectDetail }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const upload = useSetProjectLogo(project.id);
  const remove = useRemoveProjectLogo(project.id);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
      toast.error('Choose a JPEG, PNG or WebP image.');
      return;
    }
    try {
      // A PNG keeps its transparency; only an oversized photo is shrunk.
      await upload.mutateAsync(file.type === 'image/png' && file.size < 1024 * 1024 ? file : await prepareImage(file));
      toast.success('Logo saved');
    } catch (caught) {
      toast.error(`Logo not saved: ${(caught as Error).message}`);
    }
  }

  async function handleRemove() {
    try {
      await remove.mutateAsync();
      toast.success('Logo removed');
    } catch (caught) {
      toast.error(`Logo not removed: ${(caught as Error).message}`);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input ref={inputRef} type="file" accept={PHOTO_TYPES.join(',')} className="sr-only" tabIndex={-1} onChange={(event) => void handleFile(event)} aria-label="Logo image" />
      <Button variant="secondary" size="sm" onClick={() => inputRef.current?.click()} loading={upload.isPending}>
        {!upload.isPending && <Upload className="size-4" aria-hidden="true" />}
        {project.logoUpdatedAt ? 'Replace logo' : 'Upload logo'}
      </Button>
      {project.logoUpdatedAt && (
        <Button variant="ghost" size="sm" className="text-danger-strong" onClick={() => void handleRemove()} loading={remove.isPending}>
          Remove
        </Button>
      )}
    </div>
  );
}
