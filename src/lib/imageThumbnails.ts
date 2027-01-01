export const MAX_PORTRAIT_ORIGINAL_BYTES = 1 * 1024 * 1024; // 1 MB
export const MAX_NEWS_ORIGINAL_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_THUMBNAIL_BYTES = 256 * 1024; // 256 KB

export const PORTRAIT_THUMBNAIL_SIZE_PX = 256;
export const PORTRAIT_THUMBNAIL_MIN_PX = 192;
export const PORTRAIT_THUMBNAIL_TARGET_MAX_BYTES = 25 * 1024; // objetivo 8-25 KB
export const NEWS_THUMBNAIL_MAX_PX = 640;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface WebpThumbnailResult {
  blob: Blob;
  bytes: Uint8Array;
  width: number;
  height: number;
  mimeType: 'image/webp';
}

export function validatePortraitAspectAndSize(
  sizeBytes: number,
  mimeType: string,
  dimensions?: ImageDimensions
): { ok: true } | { ok: false; message: string } {
  const normalizedMime = mimeType.trim().toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(normalizedMime)) {
    return {
      ok: false,
      message: 'Formato no permitido. Usa únicamente imágenes JPEG, PNG o WebP.',
    };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, message: 'La imagen está vacía o no es válida.' };
  }
  if (sizeBytes > MAX_PORTRAIT_ORIGINAL_BYTES) {
    return {
      ok: false,
      message: `El retrato original supera el límite seguro de 1 MB (${Math.round(sizeBytes / 1024)} KB).`,
    };
  }
  if (dimensions) {
    if (dimensions.width <= 0 || dimensions.height <= 0) {
      return { ok: false, message: 'Las dimensiones del retrato no son válidas.' };
    }
    const maxSide = Math.max(dimensions.width, dimensions.height);
    const diff = Math.abs(dimensions.width - dimensions.height);
    if (diff / maxSide > 0.02) {
      return {
        ok: false,
        message: `El retrato debe tener proporción cuadrada 1:1 (actual: ${dimensions.width}×${dimensions.height} px).`,
      };
    }
  }
  return { ok: true };
}

export function computeThumbnailDimensions(
  sourceWidth: number,
  sourceHeight: number,
  options: { maxDimension: number; squareCrop?: boolean }
): {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dw: number;
  dh: number;
} {
  const { maxDimension, squareCrop = false } = options;
  if (squareCrop) {
    const side = Math.min(sourceWidth, sourceHeight);
    const sx = Math.floor((sourceWidth - side) / 2);
    const sy = Math.floor((sourceHeight - side) / 2);
    const target = Math.min(maxDimension, side);
    return { sx, sy, sw: side, sh: side, dw: target, dh: target };
  }
  const largest = Math.max(sourceWidth, sourceHeight);
  if (largest > maxDimension) {
    const scale = maxDimension / largest;
    return {
      sx: 0,
      sy: 0,
      sw: sourceWidth,
      sh: sourceHeight,
      dw: Math.max(1, Math.round(sourceWidth * scale)),
      dh: Math.max(1, Math.round(sourceHeight * scale)),
    };
  }
  return {
    sx: 0,
    sy: 0,
    sw: sourceWidth,
    sh: sourceHeight,
    dw: sourceWidth,
    dh: sourceHeight,
  };
}

export async function readImageDimensions(file: Blob): Promise<ImageDimensions> {
  const bitmap = await createImageBitmap(file);
  try {
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

async function encodeCanvasWebp(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (!result) {
          reject(new Error('El navegador no pudo codificar la miniatura WebP.'));
          return;
        }
        resolve(result);
      },
      'image/webp',
      quality
    );
  });
}

/**
 * Genera una miniatura WebP ligera en el navegador mediante Canvas.
 * - Retratos: recorte cuadrado 192–256 px, objetivo 8–25 KB (tope estricto 256 KB).
 * - Noticias: redimensionado proporcional <= 640 px (tope estricto 256 KB).
 */
export async function generateWebpThumbnail(
  file: Blob,
  options: {
    maxDimension: number;
    quality?: number;
    squareCrop?: boolean;
    targetMaxBytes?: number;
    minDimension?: number;
  }
): Promise<WebpThumbnailResult> {
  const {
    maxDimension,
    quality = 0.78,
    squareCrop = false,
    targetMaxBytes,
    minDimension = squareCrop ? PORTRAIT_THUMBNAIL_MIN_PX : 320,
  } = options;

  const bitmap = await createImageBitmap(file);
  try {
    let dim = maxDimension;
    let currentQuality = quality;
    let bestBlob: Blob | null = null;
    let bestWidth = 0;
    let bestHeight = 0;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const rect = computeThumbnailDimensions(bitmap.width, bitmap.height, {
        maxDimension: dim,
        squareCrop,
      });
      const canvas = document.createElement('canvas');
      canvas.width = rect.dw;
      canvas.height = rect.dh;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2D no disponible en este navegador.');
      }
      ctx.drawImage(
        bitmap,
        rect.sx,
        rect.sy,
        rect.sw,
        rect.sh,
        0,
        0,
        rect.dw,
        rect.dh
      );

      const blob = await encodeCanvasWebp(canvas, currentQuality);
      if (blob.type && blob.type !== 'image/webp') {
        throw new Error(
          'Este navegador no admite codificación WebP en Canvas para miniaturas.'
        );
      }

      bestBlob = blob;
      bestWidth = rect.dw;
      bestHeight = rect.dh;

      const withinTarget = !targetMaxBytes || blob.size <= targetMaxBytes;
      if (withinTarget && blob.size <= MAX_THUMBNAIL_BYTES) {
        break;
      }

      if (currentQuality > 0.56) {
        currentQuality = Math.max(0.5, Number((currentQuality - 0.1).toFixed(2)));
      } else if (dim > minDimension) {
        dim = Math.max(minDimension, Math.round(dim * 0.8));
      } else {
        break;
      }
    }

    if (!bestBlob) {
      throw new Error('No se pudo generar la miniatura WebP.');
    }
    if (bestBlob.size > MAX_THUMBNAIL_BYTES) {
      throw new Error(
        `La miniatura supera el límite seguro de 256 KB (${Math.round(bestBlob.size / 1024)} KB).`
      );
    }

    const bytes = new Uint8Array(await bestBlob.arrayBuffer());
    return {
      blob: bestBlob,
      bytes,
      width: bestWidth,
      height: bestHeight,
      mimeType: 'image/webp',
    };
  } finally {
    bitmap.close();
  }
}

export async function preparePortraitUploadAssets(file: File): Promise<{
  originalBytes: Uint8Array;
  originalMimeType: string;
  originalDimensions: ImageDimensions;
  thumbnail: WebpThumbnailResult;
}> {
  const originalDimensions = await readImageDimensions(file);
  const check = validatePortraitAspectAndSize(
    file.size,
    file.type,
    originalDimensions
  );
  if (!check.ok) {
    throw new Error(check.message);
  }
  const thumbnail = await generateWebpThumbnail(file, {
    maxDimension: PORTRAIT_THUMBNAIL_SIZE_PX,
    minDimension: PORTRAIT_THUMBNAIL_MIN_PX,
    quality: 0.78,
    squareCrop: true,
    targetMaxBytes: PORTRAIT_THUMBNAIL_TARGET_MAX_BYTES,
  });
  const originalBytes = new Uint8Array(await file.arrayBuffer());
  return {
    originalBytes,
    originalMimeType: file.type.trim().toLowerCase(),
    originalDimensions,
    thumbnail,
  };
}

export async function prepareNewsThumbnail(
  file: Blob
): Promise<WebpThumbnailResult> {
  if (file.size > MAX_NEWS_ORIGINAL_BYTES) {
    throw new Error('La imagen de noticia supera el límite seguro de 5 MB.');
  }
  return generateWebpThumbnail(file, {
    maxDimension: NEWS_THUMBNAIL_MAX_PX,
    quality: 0.78,
    squareCrop: false,
  });
}
