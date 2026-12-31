/** Sharp on a large phone, where a card is about 1,100 pixels wide. */
const MAX_SIDE = 1400;
/** Below this it would look blurred on the card. */
export const MIN_WIDTH = 700;
/** The server refuses anything larger (`MAX_QUEST_PICTURE_BYTES`). */
const MAX_BYTES = 512 * 1024;
const QUALITIES = [0.84, 0.72, 0.6, 0.45] as const;

/** The size a picture is sent at: never enlarged, never longer than `MAX_SIDE`. */
export const sentSize = (width: number, height: number): { width: number; height: number } => {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
};

/** Shown to staff as it is. */
export class PictureError extends Error {}

const jpeg = (canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

/**
 * The chosen file, redrawn as a small JPEG. Redrawing also leaves behind
 * whatever the camera wrote into the file, such as where it was taken.
 */
export const prepareQuestPicture = async (file: Blob): Promise<Blob> => {
  const picture = await createImageBitmap(file).catch(() => undefined);
  if (!picture) throw new PictureError('That file isn’t a picture this browser can open.');
  try {
    if (picture.width < MIN_WIDTH)
      throw new PictureError(`Choose a picture at least ${MIN_WIDTH} pixels wide.`);
    const canvas = document.createElement('canvas');
    Object.assign(canvas, sentSize(picture.width, picture.height));
    const context = canvas.getContext('2d');
    if (!context) throw new PictureError('This browser can’t prepare pictures. Try another one.');
    // A JPEG has no see-through parts; without this they would turn black.
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    for (const quality of QUALITIES) {
      const made = await jpeg(canvas, quality);
      if (made && made.size <= MAX_BYTES) return made;
    }
    throw new PictureError('That picture is too detailed to shrink. Try another one.');
  } finally {
    picture.close();
  }
};
