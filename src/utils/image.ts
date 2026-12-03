/**
 * Compresses and normalizes a photo (JPEG/PNG/WEBP/HEIC) to max 1280px JPEG
 * so Gemini Vision scans complete fast and cleanly.
 */
export async function prepareImageForScan(fileOrBlob: Blob): Promise<{
  base64: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  previewUrl: string;
}> {
  const previewUrl = URL.createObjectURL(fileOrBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode selected image."));
      el.src = previewUrl;
    });

    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable.");
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    const base64 = dataUrl.split(",")[1] ?? "";
    return {
      base64,
      mimeType: "image/jpeg",
      previewUrl,
    };
  } catch (err) {
    URL.revokeObjectURL(previewUrl);
    throw err;
  }
}

export function canvasToBase64Jpeg(canvas: HTMLCanvasElement): {
  base64: string;
  mimeType: "image/jpeg";
  previewUrl: string;
} {
  const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
  return {
    base64: dataUrl.split(",")[1] ?? "",
    mimeType: "image/jpeg",
    previewUrl: dataUrl,
  };
}
