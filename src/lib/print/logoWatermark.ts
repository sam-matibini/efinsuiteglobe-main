import type jsPDF from 'jspdf';

export interface PdfLogoWatermark {
  /** Image as a data URL (PNG or JPEG). */
  dataUrl: string;
  /** Natural image size, used to keep the aspect ratio. */
  width: number;
  height: number;
  /** 2–30, percent opacity. */
  opacity: number;
  /** 30–100, watermark width as a percent of the page width. */
  size: number;
}

/** Image format for jsPDF.addImage from a data URL. */
export function imageFormatFromDataUrl(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  const m = /^data:image\/(png|jpe?g|webp)/i.exec(dataUrl);
  if (!m) return 'PNG';
  const t = m[1].toLowerCase();
  return t === 'png' ? 'PNG' : t === 'webp' ? 'WEBP' : 'JPEG';
}

/**
 * Where the watermark sits on a page: centred, `size`% of the page width,
 * and never taller than 70% of the page.
 */
export function watermarkPlacement(
  pageWidth: number,
  pageHeight: number,
  imgWidth: number,
  imgHeight: number,
  sizePercent: number
): { x: number; y: number; w: number; h: number } {
  const aspect = imgWidth > 0 && imgHeight > 0 ? imgHeight / imgWidth : 1;
  let w = (pageWidth * Math.min(100, Math.max(30, sizePercent))) / 100;
  let h = w * aspect;
  const maxH = pageHeight * 0.7;
  if (h > maxH) {
    h = maxH;
    w = h / aspect;
  }
  return { x: (pageWidth - w) / 2, y: (pageHeight - h) / 2, w, h };
}

/**
 * Stamp a large, faint company logo in the centre of every page.
 * Call this after all content is drawn so pages added for long invoices get it too.
 */
export function addLogoWatermark(doc: jsPDF, wm: PdfLogoWatermark): void {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const { x, y, w, h } = watermarkPlacement(pageWidth, pageHeight, wm.width, wm.height, wm.size);
  const opacity = Math.min(30, Math.max(2, wm.opacity)) / 100;
  const format = imageFormatFromDataUrl(wm.dataUrl);

  // jsPDF's GState isn't in every type definition; feature-detect it.
  const anyDoc = doc as unknown as {
    GState?: new (o: { opacity: number }) => unknown;
    setGState?: (g: unknown) => void;
  };
  const canFade = typeof anyDoc.GState === 'function' && typeof anyDoc.setGState === 'function';
  if (!canFade) return; // Without transparency a full-strength logo would hide the invoice.

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    anyDoc.setGState!(new anyDoc.GState!({ opacity }));
    try {
      doc.addImage(wm.dataUrl, format, x, y, w, h, 'invoice-logo-watermark', 'FAST');
    } catch (e) {
      console.warn('Failed to draw logo watermark:', e);
    }
    anyDoc.setGState!(new anyDoc.GState!({ opacity: 1 }));
  }
  doc.setPage(pageCount);
}
