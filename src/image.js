// Downscale to a 0.12MP pixel budget (400×300-ish) before upload: bounds file
// size AND resolution where an edge bound lets extreme aspect ratios cheat.
const IMAGE_PIXEL_BUDGET = 400 * 300;
export async function resizeImage(file) {
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('that image is too large — 20MB max');
  }
  const bmp = await createImageBitmap(file).catch(() => {
    throw new Error("couldn't read that image — try a JPEG or PNG");
  });
  // dimensions are unknowable before the decode, which has already allocated
  // the bitmap — this bounds only the canvas below; the 20MB file check above
  // is the sole pre-decode bound
  if (bmp.width * bmp.height > 50e6) {
    bmp.close();
    throw new Error('that image has too many pixels — 50 megapixels max');
  }
  const scale = Math.min(1, Math.sqrt(IMAGE_PIXEL_BUDGET / (bmp.width * bmp.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  if (!blob) throw new Error("couldn't process that image");
  return blob;
}
