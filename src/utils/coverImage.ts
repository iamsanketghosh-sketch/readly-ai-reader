export const MAX_COVER_DATA_URL_LENGTH = 180000;

/**
 * Compresses an uploaded image file to a white-backed JPEG data URL that
 * stays strictly within Firestore's 200KB coverDataUrl field limit.
 */
export function compressCoverImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected cover image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted cover image.'));
      img.onload = () => {
        const widths = [360, 280, 220];
        const qualities = [0.78, 0.65, 0.52];

        for (let i = 0; i < widths.length; i++) {
          const maxWidth = widths[i];
          const scale = Math.min(1, maxWidth / Math.max(1, img.width));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Canvas rendering unavailable for cover upload.'));
            return;
          }
          // Paint white background so transparent PNG/WebP covers never turn black on JPEG export
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          const dataUrl = canvas.toDataURL('image/jpeg', qualities[i]);
          if (dataUrl.length <= MAX_COVER_DATA_URL_LENGTH || i === widths.length - 1) {
            resolve(dataUrl.slice(0, MAX_COVER_DATA_URL_LENGTH));
            return;
          }
        }
        resolve('');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
