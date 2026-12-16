// Big photos are shrunk in the browser (about 1600 px wide) so pages stay fast and backups small.
export const fitWidth = (w: number, max = 1600) => Math.min(1, max / w);

export async function shrink(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file), k = fitWidth(bmp.width);
  const cv = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
  return new Promise((ok) => cv.toBlob((b) => ok(b!), 'image/jpeg', 0.85));
}
