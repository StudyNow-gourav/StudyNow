export interface PdfAttachment {
  fileName: string;
  url: string;
  resolvedUrl: string;
  storedFileId: string | null;
}

export function isPdfFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase().trim();
  const lowerName = file.name.toLowerCase();
  return mime === 'application/pdf' || lowerName.endsWith('.pdf');
}

export async function validatePdfFileHeader(file: File): Promise<boolean> {
  try {
    const headerBuf = await file.slice(0, 5).arrayBuffer();
    const bytes = new Uint8Array(headerBuf);
    const sig = String.fromCharCode(...bytes);
    return sig === '%PDF-';
  } catch {
    return false;
  }
}

export function resolveUploadUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (typeof window !== 'undefined' && trimmed.startsWith('/')) {
    return `${window.location.origin}${trimmed}`;
  }
  return trimmed;
}

export function extractStoredFileIdFromUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const uploadMatch = trimmed.match(/\/uploads\/((?:pdf|vidf)_[a-zA-Z0-9_\-]+)\.[a-z0-9]+(?:\?|$)/i);
  if (uploadMatch?.[1]) {
    return uploadMatch[1];
  }
  const schemeMatch = trimmed.match(/^storedFile:\/\/([a-zA-Z0-9_\-]+)$/i);
  if (schemeMatch?.[1]) {
    return schemeMatch[1];
  }
  return null;
}

export function extractPdfAttachment(content: string): PdfAttachment | null {
  if (!content) return null;

  // Match Markdown links like [Download PDF: physics.pdf](/uploads/pdf_abc.pdf) or [PDF: physics.pdf](/uploads/pdf_abc.pdf)
  const linkRegex = /\[([^\]]+)\]\(([^)\s]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(content)) !== null) {
    const label = match[1].trim();
    const url = match[2].trim();
    const looksLikePdf =
      url.toLowerCase().includes('.pdf') ||
      label.toLowerCase().includes('.pdf') ||
      label.toLowerCase().startsWith('download pdf:') ||
      label.toLowerCase().startsWith('pdf:');

    if (looksLikePdf) {
      const cleanedName = label
        .replace(/^download\s+pdf:\s*/i, '')
        .replace(/^pdf:\s*/i, '')
        .replace(/^download\s+/i, '')
        .trim();
      const rawFileName = cleanedName || 'study-note.pdf';
      const fileName = rawFileName.toLowerCase().endsWith('.pdf')
        ? rawFileName
        : `${rawFileName}.pdf`;
      return {
        fileName,
        url,
        resolvedUrl: resolveUploadUrl(url),
        storedFileId: extractStoredFileIdFromUrl(url),
      };
    }
  }

  return null;
}
