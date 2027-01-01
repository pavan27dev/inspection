const MAX_SIDE = 1600;
const QUALITY = 0.82;

/**
 * Shrinks a photo before it is sent or kept for later. A phone camera produces images of
 * several megabytes; a defect photo reads just as well at 1600 pixels and a tenth of the size.
 * If the browser cannot decode the file, it is passed on unchanged and the server decides.
 */
export async function prepareImage(file: Blob): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const shrunk = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    return shrunk && shrunk.size < file.size ? shrunk : file.type ? file : (shrunk ?? file);
  } catch {
    return file;
  }
}

/** Opens a file the API returned in a new tab, for example a floor plan PDF. */
export function openBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  // The new tab has its own reference once it loads; release ours after it has had time to.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
