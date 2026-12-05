/** The biggest picture on each page of a PDF, as PNG. Scanned pages are one big picture each. */
export async function scannedPages(bytes: Uint8Array, from: number, count: number): Promise<{ total: number; pages: { page: number; png: Uint8Array | null }[] }> {
  const { extractImages, getDocumentProxy } = await import('unpdf'); const pdf = await getDocumentProxy(new Uint8Array(bytes)); const pages: { page: number; png: Uint8Array | null }[] = [];
  try {
    for (let n = from; n <= Math.min(pdf.numPages, from + count - 1); n++) {
      const all = await extractImages(pdf, n, { format: 'png' }).catch(() => []); const big = all.filter((i) => i.width >= 200 && i.height >= 200).sort((a, b) => b.width * b.height - a.width * a.height)[0];
      pages.push({ page: n, png: big ? big.data : null });
    }
    return { total: pdf.numPages, pages };
  } finally { await pdf.loadingTask.destroy(); }
}
