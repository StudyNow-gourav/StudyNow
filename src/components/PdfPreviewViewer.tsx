import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Loader2,
  Maximize2,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PdfAttachment } from '../lib/pdfNote';
import {
  fetchPdfBytesWithFallback,
  FileArchivedOnPcError,
  FileMissingError,
} from '../lib/storedFilesService';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfPreviewViewerProps {
  pdf: PdfAttachment;
  offlinePdfBuffer?: ArrayBuffer | null;
  isOnline: boolean;
  user?: User | null;
  restoreRequestStatus?: 'pending' | 'fulfilled' | null;
  onRequestRestore?: () => Promise<void>;
  onSignIn?: () => void;
}

interface PageMeta {
  pageNumber: number;
  width: number;
  height: number;
}

function PdfPageCanvas({
  pdfDoc,
  pageMeta,
  containerWidth,
  zoom,
}: {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageMeta: PageMeta;
  containerWidth: number;
  zoom: number;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(pageMeta.pageNumber <= 2);

  const baseScale = containerWidth > 0 ? (containerWidth - 16) / pageMeta.width : 1;
  const renderScale = Math.max(0.4, baseScale * zoom);
  const displayWidth = Math.floor(pageMeta.width * renderScale);
  const displayHeight = Math.floor(pageMeta.height * renderScale);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
          }
        }
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let activeTask: pdfjsLib.RenderTask | null = null;

    async function renderPage() {
      try {
        const page = await pdfDoc.getPage(pageMeta.pageNumber);
        if (cancelled) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const viewport = page.getViewport({ scale: renderScale });
        const targetCanvas = canvasRef.current;
        if (!targetCanvas || cancelled) return;

        targetCanvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        targetCanvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        targetCanvas.style.width = `${Math.floor(viewport.width)}px`;
        targetCanvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = targetCanvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        activeTask = page.render({
          canvasContext: ctx,
          viewport,
          canvas: targetCanvas,
        });
        await activeTask.promise;
      } catch (err) {
        if (err instanceof Error && err.name === 'RenderingCancelledException') {
          return;
        }
      }
    }

    void renderPage();

    return () => {
      cancelled = true;
      if (activeTask) {
        try {
          activeTask.cancel();
        } catch {
          // Ignore cancellation errors
        }
      }
    };
  }, [visible, pdfDoc, pageMeta.pageNumber, renderScale]);

  return (
    <div
      ref={wrapperRef}
      style={{ width: displayWidth, height: displayHeight }}
      className="mx-auto bg-white rounded-md shadow-xs border border-zinc-200 dark:border-zinc-700 overflow-hidden flex items-center justify-center relative"
    >
      <canvas ref={canvasRef} className="block" />
      <span className="absolute bottom-1.5 right-2 px-1.5 py-0.5 text-[10px] font-mono bg-zinc-900/70 text-white rounded pointer-events-none">
        {pageMeta.pageNumber}
      </span>
    </div>
  );
}

export function PdfPreviewViewer({
  pdf,
  offlinePdfBuffer,
  isOnline,
  user,
  restoreRequestStatus = null,
  onRequestRestore,
  onSignIn,
}: PdfPreviewViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [archivedInfo, setArchivedInfo] = useState<{
    fileId: string | null;
    fileName: string;
    message: string;
  } | null>(null);
  const [requestingRestore, setRequestingRestore] = useState(false);
  const [requestFeedback, setRequestFeedback] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageMeta[]>([]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      setContainerWidth(el.clientWidth);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let activeLoadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    async function loadPdf() {
      setLoading(true);
      setErrorMsg(null);
      setArchivedInfo(null);
      setPdfDoc(null);
      setPages([]);

      try {
        let bytes: Uint8Array;
        if (offlinePdfBuffer && offlinePdfBuffer.byteLength > 0) {
          bytes = new Uint8Array(offlinePdfBuffer).slice();
        } else if (isOnline) {
          bytes = await fetchPdfBytesWithFallback(pdf);
        } else {
          setErrorMsg(
            `This PDF (${pdf.fileName}) is not saved in your Offline Vault yet. Connect to the internet and tap "Save Offline" to preview it offline.`
          );
          setLoading(false);
          return;
        }

        if (cancelled) return;
        activeLoadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
        const loadedDoc = await activeLoadingTask.promise;
        if (cancelled) {
          await activeLoadingTask.destroy();
          return;
        }

        const metas: PageMeta[] = [];
        for (let p = 1; p <= loadedDoc.numPages; p++) {
          const page = await loadedDoc.getPage(p);
          if (cancelled) {
            await activeLoadingTask.destroy();
            return;
          }
          const vp = page.getViewport({ scale: 1 });
          metas.push({
            pageNumber: p,
            width: vp.width,
            height: vp.height,
          });
        }

        setPdfDoc(loadedDoc);
        setPages(metas);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof FileArchivedOnPcError) {
          setArchivedInfo({
            fileId: err.fileId,
            fileName: err.fileName,
            message: err.message,
          });
        } else if (err instanceof FileMissingError) {
          setErrorMsg(err.message);
        } else {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Could not render PDF preview.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadPdf();

    return () => {
      cancelled = true;
      if (activeLoadingTask) {
        void activeLoadingTask.destroy();
      }
    };
  }, [pdf.resolvedUrl, pdf.storedFileId, pdf.fileName, offlinePdfBuffer, isOnline, reloadNonce]);

  async function handleRequestRestoreClick() {
    if (!onRequestRestore || requestingRestore) return;
    setRequestingRestore(true);
    setRequestFeedback(null);
    try {
      await onRequestRestore();
      setRequestFeedback(
        'Restore request sent. The file will upload automatically when the owner’s PC connects online.'
      );
    } catch (err) {
      setRequestFeedback(err instanceof Error ? err.message : 'Could not send restore request.');
    } finally {
      setRequestingRestore(false);
    }
  }

  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-950 overflow-hidden">
      {/* Preview Toolbar */}
      <div className="px-3 sm:px-4 py-2 bg-white dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-zinc-700 dark:text-zinc-300 tabular-nums">
          {loading
            ? 'Loading preview...'
            : pages.length > 0
            ? `${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`
            : 'PDF Preview'}
        </span>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
            disabled={loading || !pdfDoc || zoom <= 0.6}
            aria-label="Zoom out"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-zinc-700 dark:text-zinc-200 hover:border-blue-500 disabled:opacity-40 cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="min-w-[44px] text-center font-mono text-[11px] text-zinc-600 dark:text-zinc-400 tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(2))))}
            disabled={loading || !pdfDoc || zoom >= 2.4}
            aria-label="Zoom in"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-zinc-700 dark:text-zinc-200 hover:border-blue-500 disabled:opacity-40 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            disabled={loading || !pdfDoc || zoom === 1}
            aria-label="Reset zoom"
            title="Fit to screen width"
            className="min-h-[36px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:border-blue-500 disabled:opacity-40 cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Fit</span>
          </button>
        </div>
      </div>

      {/* Scrollable In-App Page Canvas Container */}
      <div
        ref={containerRef}
        className="w-full max-h-[75dvh] overflow-y-auto overflow-x-auto p-2 sm:p-4 space-y-3 sm:space-y-4"
      >
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-blue-400" />
            <span>Rendering PDF preview...</span>
          </div>
        ) : archivedInfo ? (
          <div className="p-5 sm:p-8 max-w-md mx-auto my-6 rounded-xl bg-white dark:bg-zinc-900 border border-amber-200 dark:border-amber-800/60 text-center space-y-3">
            <Archive className="w-7 h-7 text-amber-600 dark:text-amber-400 mx-auto" />
            <div className="space-y-1">
              <h3 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Archived on Owner’s PC Storage
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                {archivedInfo.fileName} is currently archived on the owner’s PC to save cloud space. Request a restore and it will re-upload automatically when the owner’s PC connects online.
              </p>
            </div>

            {restoreRequestStatus === 'pending' ? (
              <div className="px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300">
                Restore Requested · Waiting for owner’s PC to come online.
              </div>
            ) : restoreRequestStatus === 'fulfilled' ? (
              <div className="space-y-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>File restored to cloud!</span>
                </p>
                <div>
                  <button
                    type="button"
                    onClick={() => setReloadNonce((n) => n + 1)}
                    className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-xs font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Reload PDF</span>
                  </button>
                </div>
              </div>
            ) : !user ? (
              <div className="space-y-2">
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Sign in with Google to send a restore request to the owner.
                </p>
                {onSignIn && (
                  <button
                    type="button"
                    onClick={onSignIn}
                    className="px-4 min-h-[40px] text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer"
                  >
                    Sign in to Request Restore
                  </button>
                )}
              </div>
            ) : onRequestRestore ? (
              <button
                type="button"
                disabled={requestingRestore}
                onClick={() => void handleRequestRestoreClick()}
                className="inline-flex items-center gap-1.5 px-4 min-h-[42px] text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${requestingRestore ? 'animate-spin' : ''}`} />
                <span>{requestingRestore ? 'Sending Request...' : 'Request Restore'}</span>
              </button>
            ) : null}

            {requestFeedback && (
              <p className="text-xs text-zinc-600 dark:text-zinc-400">{requestFeedback}</p>
            )}
          </div>
        ) : errorMsg ? (
          <div className="p-5 sm:p-8 max-w-md mx-auto my-6 rounded-xl bg-white dark:bg-zinc-900 border border-amber-200 dark:border-amber-800/60 text-center space-y-2">
            <AlertCircle className="w-6 h-6 text-amber-600 dark:text-amber-400 mx-auto" />
            <p className="text-xs sm:text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed">
              {errorMsg}
            </p>
          </div>
        ) : pdfDoc && pages.length > 0 ? (
          pages.map((meta) => (
            <PdfPageCanvas
              key={`${meta.pageNumber}-${zoom}`}
              pdfDoc={pdfDoc}
              pageMeta={meta}
              containerWidth={containerWidth}
              zoom={zoom}
            />
          ))
        ) : null}
      </div>
    </div>
  );
}
