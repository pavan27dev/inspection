import { useQuery } from '@tanstack/react-query';
import { ImageOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { http, type ApiError } from '@/lib/api-client';
import { PENDING_PHOTO_PREFIX, pendingPhotoBlob } from '@/lib/offline/outbox';
import { cn } from '@/lib/utils';

/** Fetches a protected file with the signed-in user's token. */
export function useFileBlob(path: string | null) {
  return useQuery<Blob, ApiError>({
    queryKey: ['file', path],
    queryFn: async ({ signal }) => {
      const id = path?.split('/').pop() ?? '';
      // A photo still waiting to be uploaded is read from the phone, not from the server.
      if (id.startsWith(PENDING_PHOTO_PREFIX)) {
        const blob = await pendingPhotoBlob(id);
        if (!blob) throw new Error('This photo is no longer on the device');
        return blob;
      }
      return (await http.get<Blob>(path as string, { responseType: 'blob', signal })).data;
    },
    enabled: path !== null,
    staleTime: 10 * 60_000,
    retry: false,
  });
}

interface AuthedImageProps {
  /** API path of the image, for example "/inspection-photos/<id>". */
  path: string;
  alt: string;
  className?: string;
}

/**
 * An image that only signed-in people with access may see. A plain <img> cannot send the
 * access token, so the file is fetched first and shown from memory.
 */
export function AuthedImage({ path, alt, className }: AuthedImageProps) {
  const { data: blob, isError } = useFileBlob(path);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blob) return;
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);

  if (isError) {
    return (
      <span className={cn('flex items-center justify-center bg-idle-tint text-muted', className)} role="img" aria-label={`${alt} (could not be loaded)`}>
        <ImageOff className="size-5" aria-hidden="true" />
      </span>
    );
  }
  if (!url) return <span className={cn('block animate-pulse bg-idle-tint', className)} role="img" aria-label={`Loading ${alt}`} />;
  return <img src={url} alt={alt} className={className} />;
}
