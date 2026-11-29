const MAX_IMAGE_SIDE = 1024;

/** 画像URLを取得し、Prompt APIへ渡せる形（長辺1024px以下）にします。 */
export async function loadImage(src: string, signal: AbortSignal): Promise<ImageBitmapSource> {
  const response = await fetch(src, { signal, credentials: 'include' });
  if (!response.ok) throw new Error(`画像を取得できません（HTTP ${response.status}）`);
  const blob = await response.blob();
  if (blob.size > 10 * 1024 * 1024) throw new Error('画像が大きすぎます（10MB超）');
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1) return bitmap;
    const resized = await createImageBitmap(bitmap, {
      resizeWidth: Math.round(bitmap.width * scale),
      resizeHeight: Math.round(bitmap.height * scale),
      resizeQuality: 'high',
    });
    bitmap.close();
    return resized;
  } catch {
    // SVGなどcreateImageBitmapで直接読めない形式はcanvasへ描画して渡します。
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const width = img.naturalWidth || 512;
      const height = img.naturalHeight || 512;
      const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
