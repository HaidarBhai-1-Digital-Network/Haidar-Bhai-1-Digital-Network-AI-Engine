import {
  AlertCircle,
  Archive,
  ArrowLeft,
  Check,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FileType2,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Music,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import type { LiveSessionFile } from '../types';

function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx === -1) return '';
  return filename.slice(idx).toLowerCase();
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function isImageFileRecord(file: Pick<LiveSessionFile, 'originalFilename' | 'mimeType'>): boolean {
  const ext = getFileExtension(file.originalFilename);
  const mime = (file.mimeType || '').toLowerCase();
  return (
    mime.startsWith('image/') ||
    ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext)
  ) && ext !== '.psd';
}

export function matchLiveFileForMessage(
  content: string,
  files: LiveSessionFile[]
): LiveSessionFile | null {
  const marker = 'shared file:';
  const idx = content.indexOf(marker);
  if (idx === -1) return null;
  const filename = content.slice(idx + marker.length).trim();
  if (!filename) return null;
  const senderPrefix = content.slice(0, idx).trim();
  const exactActive = files.find(
    (f) =>
      f.originalFilename === filename &&
      !f.revokedAt &&
      (!senderPrefix || f.uploaderName === senderPrefix)
  );
  if (exactActive) return exactActive;
  const anyActive = files.find((f) => f.originalFilename === filename && !f.revokedAt);
  if (anyActive) return anyActive;
  return files.find((f) => f.originalFilename === filename) || null;
}

export function LiveFileTypeBadge({
  filename,
  mimeType,
}: {
  filename: string;
  mimeType?: string;
}) {
  const ext = getFileExtension(filename);
  const mime = (mimeType || '').toLowerCase();

  if (mime.startsWith('image/') && ext !== '.psd') {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
        <ImageIcon className="h-4 w-4" />
      </span>
    );
  }
  if (ext === '.pdf' || mime === 'application/pdf') {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-100 text-[10px] font-bold text-red-700 dark:bg-red-950/60 dark:text-red-300">
        PDF
      </span>
    );
  }
  if (ext === '.zip' || mime.includes('zip')) {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
        <Archive className="h-4 w-4" />
      </span>
    );
  }
  if (ext === '.csv' || ext === '.xlsx') {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
        <FileSpreadsheet className="h-4 w-4" />
      </span>
    );
  }
  if (ext === '.json' || ext === '.jsx') {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
        <FileCode2 className="h-4 w-4" />
      </span>
    );
  }
  if (mime.startsWith('audio/') || ['.mp3', '.wav', '.ogg', '.webm', '.m4a'].includes(ext)) {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300">
        <Music className="h-4 w-4" />
      </span>
    );
  }
  if (mime.startsWith('video/')) {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
        <Video className="h-4 w-4" />
      </span>
    );
  }
  if (['.ai', '.psd', '.eps'].includes(ext)) {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-100 text-[10px] font-bold uppercase text-orange-700 dark:bg-orange-950/60 dark:text-orange-300">
        {ext.slice(1)}
      </span>
    );
  }
  if (['.docx', '.pptx', '.txt', '.md'].includes(ext) || mime.startsWith('text/')) {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
        <FileText className="h-4 w-4" />
      </span>
    );
  }
  return (
    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
      <FileType2 className="h-4 w-4" />
    </span>
  );
}

export function LiveFileThumbnail({
  sessionId,
  file,
  asRole,
  sizeClass = 'h-12 w-12',
  onClick,
}: {
  sessionId: string;
  file: LiveSessionFile;
  asRole?: 'officer' | 'monitor';
  sizeClass?: string;
  onClick: () => void;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    void api
      .fetchLiveSupportFileBlobUrl(sessionId, file.id, asRole)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setBlobUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [asRole, file.id, sessionId]);

  if (!blobUrl) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`flex ${sizeClass} shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-100 text-slate-400 hover:border-teal-500 dark:border-slate-700 dark:bg-slate-800`}
        title="ফাইল ওপেন করুন"
      >
        <ImageIcon className="h-4 w-4" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className={`hb-btn-anim group relative ${sizeClass} shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800`}
      title="ক্লিক করে বড় করে দেখুন"
    >
      <img
        src={blobUrl}
        alt={file.originalFilename}
        referrerPolicy="no-referrer"
        className="h-full w-full object-cover"
      />
      <span className="absolute inset-0 flex items-center justify-center bg-slate-950/35 opacity-0 transition-opacity group-hover:opacity-100">
        <Maximize2 className="h-3.5 w-3.5 text-white" />
      </span>
    </button>
  );
}

export function ChatInlineFileCard({
  sessionId,
  file,
  fallbackFilename,
  isMine,
  asRole,
  onOpen,
  onDownload,
}: {
  sessionId: string;
  file: LiveSessionFile | null;
  fallbackFilename: string;
  isMine: boolean;
  asRole?: 'officer' | 'monitor';
  onOpen: (f: LiveSessionFile) => void;
  onDownload: (f: LiveSessionFile) => void;
}) {
  const filename = file?.originalFilename || fallbackFilename;
  const revoked = Boolean(file?.revokedAt);
  const isImg = Boolean(file && !revoked && isImageFileRecord(file));

  return (
    <div
      className={`flex flex-col gap-2 rounded-lg border p-2 ${
        isMine
          ? 'border-teal-500/50 bg-teal-800/50 text-white'
          : 'border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-100'
      }`}
    >
      {isImg && file && (
        <LiveFileThumbnail
          sessionId={sessionId}
          file={file}
          asRole={asRole}
          sizeClass="h-32 w-full max-w-[240px]"
          onClick={() => onOpen(file)}
        />
      )}

      <div className="flex items-center gap-2">
        {!isImg && <LiveFileTypeBadge filename={filename} mimeType={file?.mimeType} />}
        <div className="min-w-0 flex-1">
          <div className="max-w-[200px] truncate text-xs font-semibold">{filename}</div>
          <div
            className={`text-[10px] tabular-nums ${
              isMine ? 'text-teal-100/85' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {revoked
              ? 'ফাইলটি মুছে ফেলা হয়েছে'
              : file
                ? formatFileSize(file.sizeBytes)
                : 'Shared file'}
          </div>
        </div>
      </div>

      {file && !revoked && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpen(file)}
            className={`hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-semibold ${
              isMine
                ? 'bg-gradient-to-r from-white to-emerald-50 text-teal-800 shadow-xs hover:from-emerald-50 hover:to-teal-100'
                : 'bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-xs hover:from-teal-500 hover:to-emerald-500'
            }`}
          >
            <Eye className="h-3 w-3" />
            <span>ওপেন / দেখুন</span>
          </button>
          <button
            type="button"
            onClick={() => onDownload(file)}
            className={`hb-btn-anim inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium ${
              isMine
                ? 'border-teal-300/60 bg-teal-900/50 text-white hover:bg-teal-900/80'
                : 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60'
            }`}
            title="Download file"
          >
            <Download className="h-3 w-3" />
            <span>Download</span>
          </button>
        </div>
      )}
    </div>
  );
}

interface ZipEntryInfo {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  compressionMethod: number;
  localHeaderOffset: number;
  isDirectory: boolean;
}

function parseZipDirectory(bytes: Uint8Array): ZipEntryInfo[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return [];

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset >= bytes.length) return [];

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const entries: ZipEntryInfo[] = [];
  let cursor = cdOffset;

  for (let idx = 0; idx < totalEntries && cursor + 46 <= bytes.length; idx++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameEnd = Math.min(bytes.length, cursor + 46 + nameLen);
    const name = decoder.decode(bytes.subarray(cursor + 46, nameEnd));
    entries.push({
      name,
      compressedSize,
      uncompressedSize,
      compressionMethod,
      localHeaderOffset,
      isDirectory: name.endsWith('/'),
    });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function extractZipEntryBytes(
  bytes: Uint8Array,
  entry: ZipEntryInfo
): Promise<Uint8Array | null> {
  if (entry.isDirectory || entry.uncompressedSize > 12_000_000) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = entry.localHeaderOffset;
  if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) {
    return null;
  }
  const nameLen = view.getUint16(offset + 26, true);
  const extraLen = view.getUint16(offset + 28, true);
  const dataStart = offset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) return null;

  const compressedSlice = bytes.slice(dataStart, dataEnd);
  if (entry.compressionMethod === 0) {
    return compressedSlice;
  }
  if (entry.compressionMethod === 8 && typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([compressedSlice])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const decompressedBuf = await new Response(stream).arrayBuffer();
    return new Uint8Array(decompressedBuf);
  }
  return null;
}

function parseCsvRows(text: string, maxRows = 300): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
      if (rows.length >= maxRows) break;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows) break;
    } else {
      cell += ch;
    }
  }
  if ((cell.length > 0 || row.length > 0) && rows.length < maxRows) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function extractXmlTextParagraphs(xmlString: string, paragraphTagLocal = 'p'): string[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'text/xml');
  const allEls = Array.from(doc.getElementsByTagName('*'));
  const paragraphs: string[] = [];
  for (const el of allEls) {
    if (el.localName === paragraphTagLocal) {
      const txt = (el.textContent || '').trim();
      if (txt) paragraphs.push(txt);
    }
  }
  return paragraphs;
}

function extractXlsxSharedStringsAndFirstSheet(
  sharedXml: string | null,
  sheetXml: string | null
): string[][] {
  const sharedStrings: string[] = [];
  if (sharedXml) {
    const doc = new DOMParser().parseFromString(sharedXml, 'text/xml');
    const items = Array.from(doc.getElementsByTagName('*')).filter((el) => el.localName === 'si');
    for (const si of items) {
      sharedStrings.push(si.textContent || '');
    }
  }
  if (!sheetXml) return [];
  const doc = new DOMParser().parseFromString(sheetXml, 'text/xml');
  const rowEls = Array.from(doc.getElementsByTagName('*'))
    .filter((el) => el.localName === 'row')
    .slice(0, 150);

  const table: string[][] = [];
  for (const rowEl of rowEls) {
    const cells = Array.from(rowEl.children).filter((c) => c.localName === 'c');
    const rowValues: string[] = [];
    for (const c of cells) {
      const t = c.getAttribute('t');
      const vEl = Array.from(c.children).find((ch) => ch.localName === 'v');
      const isEl = Array.from(c.children).find((ch) => ch.localName === 'is');
      let val = '';
      if (t === 's' && vEl?.textContent) {
        const idx = Number(vEl.textContent);
        val = sharedStrings[idx] ?? vEl.textContent;
      } else if (isEl) {
        val = isEl.textContent || '';
      } else if (vEl?.textContent) {
        val = vEl.textContent;
      }
      rowValues.push(val);
    }
    if (rowValues.some((v) => v !== '')) {
      table.push(rowValues);
    }
  }
  return table;
}

type ParsedPreviewState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'image'; url: string }
  | { kind: 'pdf'; url: string }
  | { kind: 'audio'; url: string }
  | { kind: 'video'; url: string }
  | { kind: 'text'; text: string; language: 'json' | 'csv' | 'markdown' | 'plain' }
  | {
      kind: 'office';
      label: string;
      paragraphs: string[];
      tableRows: string[][];
      entries: ZipEntryInfo[];
    }
  | {
      kind: 'zip';
      entries: ZipEntryInfo[];
      rawBytes: Uint8Array;
    }
  | { kind: 'binary'; ext: string; mimeType: string };

export function LiveFilePreviewModal({
  file,
  sessionId,
  asRole,
  onClose,
  onDownload,
}: {
  file: LiveSessionFile | null;
  sessionId: string;
  asRole?: 'officer' | 'monitor';
  onClose: () => void;
  onDownload: (file: LiveSessionFile) => void;
}) {
  const [state, setState] = useState<ParsedPreviewState>({ kind: 'loading' });
  const [imgZoomed, setImgZoomed] = useState(false);
  const [csvRawMode, setCsvRawMode] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [zipInnerPreview, setZipInnerPreview] = useState<{
    name: string;
    state: ParsedPreviewState;
  } | null>(null);

  useEffect(() => {
    if (!file) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zipInnerPreview) {
          setZipInnerPreview(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [file, onClose, zipInnerPreview]);

  useEffect(() => {
    if (!file || !sessionId) return;
    let active = true;
    const createdUrls: string[] = [];
    setState({ kind: 'loading' });
    setImgZoomed(false);
    setCsvRawMode(false);
    setCopiedText(false);
    setZipInnerPreview(null);

    const loadPreview = async () => {
      try {
        const { blob, blobUrl, mimeType } = await api.fetchLiveSupportFileBlob(
          sessionId,
          file.id,
          asRole,
          true
        );
        createdUrls.push(blobUrl);
        if (!active) return;

        const ext = getFileExtension(file.originalFilename);
        const lowerMime = (mimeType || file.mimeType || '').toLowerCase();

        if (isImageFileRecord({ originalFilename: file.originalFilename, mimeType: lowerMime })) {
          setState({ kind: 'image', url: blobUrl });
          return;
        }

        if (ext === '.pdf' || lowerMime === 'application/pdf') {
          const pdfBlobUrl =
            lowerMime === 'application/pdf'
              ? blobUrl
              : URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
          if (pdfBlobUrl !== blobUrl) createdUrls.push(pdfBlobUrl);
          setState({ kind: 'pdf', url: pdfBlobUrl });
          return;
        }

        if (
          lowerMime.startsWith('audio/') ||
          ['.mp3', '.wav', '.ogg', '.webm', '.m4a'].includes(ext)
        ) {
          setState({ kind: 'audio', url: blobUrl });
          return;
        }

        if (lowerMime.startsWith('video/')) {
          setState({ kind: 'video', url: blobUrl });
          return;
        }

        if (
          ['.txt', '.md', '.csv', '.json', '.jsx'].includes(ext) ||
          lowerMime.startsWith('text/') ||
          lowerMime === 'application/json'
        ) {
          const rawText = await blob.text();
          if (!active) return;
          if (ext === '.json' || lowerMime === 'application/json') {
            try {
              const formatted = JSON.stringify(JSON.parse(rawText), null, 2);
              setState({ kind: 'text', text: formatted, language: 'json' });
            } catch {
              setState({ kind: 'text', text: rawText, language: 'plain' });
            }
          } else if (ext === '.csv' || lowerMime === 'text/csv') {
            setState({ kind: 'text', text: rawText, language: 'csv' });
          } else if (ext === '.md') {
            setState({ kind: 'text', text: rawText, language: 'markdown' });
          } else {
            setState({ kind: 'text', text: rawText, language: 'plain' });
          }
          return;
        }

        const buf = await blob.arrayBuffer();
        if (!active) return;
        const bytes = new Uint8Array(buf);

        // Adobe Illustrator (.ai) files saved with PDF compatibility start with %PDF-
        if (ext === '.ai' || ext === '.eps') {
          const header = new TextDecoder('ascii').decode(bytes.subarray(0, 8));
          if (header.startsWith('%PDF-')) {
            const pdfBlobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
            createdUrls.push(pdfBlobUrl);
            setState({ kind: 'pdf', url: pdfBlobUrl });
            return;
          }
        }

        if (['.zip', '.docx', '.xlsx', '.pptx'].includes(ext) || lowerMime.includes('zip')) {
          const entries = parseZipDirectory(bytes);
          if (ext === '.docx' && entries.length > 0) {
            const docEntry = entries.find((e) => e.name === 'word/document.xml');
            const xmlBytes = docEntry ? await extractZipEntryBytes(bytes, docEntry) : null;
            const paragraphs = xmlBytes
              ? extractXmlTextParagraphs(new TextDecoder('utf-8').decode(xmlBytes), 'p')
              : [];
            if (!active) return;
            setState({
              kind: 'office',
              label: 'Word Document (.docx)',
              paragraphs,
              tableRows: [],
              entries,
            });
            return;
          }
          if (ext === '.pptx' && entries.length > 0) {
            const slideEntries = entries
              .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.name))
              .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
              .slice(0, 30);
            const paragraphs: string[] = [];
            for (let i = 0; i < slideEntries.length; i++) {
              const xmlBytes = await extractZipEntryBytes(bytes, slideEntries[i]);
              if (xmlBytes) {
                const lines = extractXmlTextParagraphs(
                  new TextDecoder('utf-8').decode(xmlBytes),
                  'p'
                );
                if (lines.length > 0) {
                  paragraphs.push(`--- Slide ${i + 1} ---`);
                  paragraphs.push(...lines);
                }
              }
            }
            if (!active) return;
            setState({
              kind: 'office',
              label: 'PowerPoint Presentation (.pptx)',
              paragraphs,
              tableRows: [],
              entries,
            });
            return;
          }
          if (ext === '.xlsx' && entries.length > 0) {
            const sharedEntry = entries.find((e) => e.name === 'xl/sharedStrings.xml');
            const sheetEntry = entries.find((e) => /^xl\/worksheets\/sheet1\.xml$/i.test(e.name));
            const sharedBytes = sharedEntry ? await extractZipEntryBytes(bytes, sharedEntry) : null;
            const sheetBytes = sheetEntry ? await extractZipEntryBytes(bytes, sheetEntry) : null;
            const tableRows = extractXlsxSharedStringsAndFirstSheet(
              sharedBytes ? new TextDecoder('utf-8').decode(sharedBytes) : null,
              sheetBytes ? new TextDecoder('utf-8').decode(sheetBytes) : null
            );
            if (!active) return;
            setState({
              kind: 'office',
              label: 'Excel Spreadsheet (.xlsx)',
              paragraphs: [],
              tableRows,
              entries,
            });
            return;
          }
          if (entries.length > 0) {
            setState({ kind: 'zip', entries, rawBytes: bytes });
            return;
          }
        }

        setState({ kind: 'binary', ext: ext || 'file', mimeType: lowerMime });
      } catch (err) {
        if (!active) return;
        setState({
          kind: 'error',
          message: err instanceof Error ? err.message : 'ফাইলটি প্রিভিউ করা যায়নি।',
        });
      }
    };

    void loadPreview();

    return () => {
      active = false;
      for (const u of createdUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [asRole, file, sessionId]);

  const activeState = zipInnerPreview?.state || state;
  const csvRows = useMemo(() => {
    if (activeState.kind === 'text' && activeState.language === 'csv') {
      return parseCsvRows(activeState.text);
    }
    return [];
  }, [activeState]);

  const handleOpenZipEntry = async (
    entry: ZipEntryInfo,
    rawBytes: Uint8Array
  ) => {
    if (entry.isDirectory) return;
    const ext = getFileExtension(entry.name);
    setZipInnerPreview({ name: entry.name, state: { kind: 'loading' } });
    try {
      const extracted = await extractZipEntryBytes(rawBytes, entry);
      if (!extracted) {
        setZipInnerPreview({
          name: entry.name,
          state: {
            kind: 'error',
            message: 'এই ফাইলটি বড় বা আনসাপোর্টেড কমপ্রেশনে রয়েছে—পুরো ZIP ডাউনলোড করে দেখুন।',
          },
        });
        return;
      }
      if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext)) {
        const mime =
          ext === '.svg'
            ? 'image/svg+xml'
            : ext === '.png'
              ? 'image/png'
              : ext === '.webp'
                ? 'image/webp'
                : ext === '.gif'
                  ? 'image/gif'
                  : 'image/jpeg';
        const url = URL.createObjectURL(new Blob([new Uint8Array(extracted)], { type: mime }));
        setZipInnerPreview({ name: entry.name, state: { kind: 'image', url } });
      } else if (ext === '.pdf') {
        const url = URL.createObjectURL(
          new Blob([new Uint8Array(extracted)], { type: 'application/pdf' })
        );
        setZipInnerPreview({ name: entry.name, state: { kind: 'pdf', url } });
      } else if (['.txt', '.md', '.csv', '.json', '.jsx', '.xml', '.html', '.css'].includes(ext)) {
        const rawText = new TextDecoder('utf-8').decode(extracted);
        if (ext === '.json') {
          try {
            setZipInnerPreview({
              name: entry.name,
              state: {
                kind: 'text',
                text: JSON.stringify(JSON.parse(rawText), null, 2),
                language: 'json',
              },
            });
            return;
          } catch {
            // Fall through to plain
          }
        }
        setZipInnerPreview({
          name: entry.name,
          state: {
            kind: 'text',
            text: rawText,
            language: ext === '.csv' ? 'csv' : ext === '.md' ? 'markdown' : 'plain',
          },
        });
      } else {
        setZipInnerPreview({
          name: entry.name,
          state: { kind: 'binary', ext: ext || 'file', mimeType: 'application/octet-stream' },
        });
      }
    } catch {
      setZipInnerPreview({
        name: entry.name,
        state: { kind: 'error', message: 'ZIP-এর ভেতরের ফাইলটি পড়া যায়নি।' },
      });
    }
  };

  if (!file) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/85 p-3 sm:p-5 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {zipInnerPreview ? (
              <button
                type="button"
                onClick={() => setZipInnerPreview(null)}
                className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>ZIP তালিকা</span>
              </button>
            ) : (
              <LiveFileTypeBadge filename={file.originalFilename} mimeType={file.mimeType} />
            )}
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-white sm:text-sm">
                {zipInnerPreview ? zipInnerPreview.name : file.originalFilename}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {formatFileSize(file.sizeBytes)} · প্রেরক: {file.uploaderName}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {activeState.kind === 'image' && (
              <button
                type="button"
                onClick={() => setImgZoomed((z) => !z)}
                className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-600/60 bg-indigo-950/60 px-2.5 text-xs font-medium text-indigo-200 hover:bg-indigo-900/70"
                title={imgZoomed ? 'Fit to screen' : 'Zoom 100%'}
              >
                {imgZoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{imgZoomed ? 'Fit' : 'Zoom'}</span>
              </button>
            )}
            {activeState.kind === 'text' && activeState.language === 'csv' && (
              <button
                type="button"
                onClick={() => setCsvRawMode((r) => !r)}
                className="hb-btn-anim inline-flex h-8 items-center rounded-lg border border-sky-600/60 bg-sky-950/60 px-2.5 text-xs font-medium text-sky-200 hover:bg-sky-900/70"
              >
                {csvRawMode ? 'Table View' : 'Raw Text'}
              </button>
            )}
            {activeState.kind === 'text' && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(activeState.text);
                  setCopiedText(true);
                  window.setTimeout(() => setCopiedText(false), 2000);
                }}
                className="hb-btn-anim inline-flex h-8 items-center gap-1 rounded-lg border border-cyan-600/60 bg-cyan-950/60 px-2.5 text-xs font-medium text-cyan-200 hover:bg-cyan-900/70"
              >
                {copiedText ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedText ? 'Copied' : 'Copy'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onDownload(file)}
              className="hb-btn-anim inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-3 text-xs font-semibold text-white shadow-xs hover:from-teal-500 hover:to-emerald-500"
            >
              <Download className="h-3.5 w-3.5" />
              <span>ডাউনলোড</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="hb-btn-anim inline-flex h-8 w-8 items-center justify-center rounded-lg bg-rose-950/70 text-rose-200 hover:bg-gradient-to-r hover:from-rose-600 hover:to-red-600 hover:text-white"
              aria-label="Close file preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Preview Stage */}
        <div className="min-h-[260px] flex-1 overflow-auto bg-slate-950/70 p-4">
          {activeState.kind === 'loading' && (
            <div className="flex h-64 flex-col items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-teal-400" />
              <span>ফাইল লোড ও প্রিভিউ প্রস্তুত হচ্ছে...</span>
            </div>
          )}

          {activeState.kind === 'error' && (
            <div className="mx-auto my-8 max-w-md rounded-xl border border-red-900/60 bg-red-950/30 p-5 text-center text-xs text-red-200">
              <AlertCircle className="mx-auto mb-2 h-6 w-6 text-red-400" />
              <div className="font-semibold">{activeState.message}</div>
              <button
                type="button"
                onClick={() => onDownload(file)}
                className="hb-btn-anim mt-4 inline-flex h-8 items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 text-xs font-semibold text-white hover:bg-teal-500"
              >
                <Download className="h-3.5 w-3.5" />
                <span>ডাউনলোড করে দেখুন</span>
              </button>
            </div>
          )}

          {activeState.kind === 'image' && (
            <div className="flex min-h-[260px] items-center justify-center overflow-auto">
              <img
                src={activeState.url}
                alt={zipInnerPreview ? zipInnerPreview.name : file.originalFilename}
                referrerPolicy="no-referrer"
                className={
                  imgZoomed
                    ? 'max-w-none rounded-lg'
                    : 'max-h-[75vh] w-auto max-w-full rounded-lg object-contain'
                }
              />
            </div>
          )}

          {activeState.kind === 'pdf' && (
            <iframe
              src={activeState.url}
              title={zipInnerPreview ? zipInnerPreview.name : file.originalFilename}
              className="h-[75vh] w-full rounded-xl border border-slate-700 bg-white"
            />
          )}

          {activeState.kind === 'audio' && (
            <div className="mx-auto my-10 flex max-w-md flex-col items-center gap-4 rounded-xl border border-slate-800 bg-slate-900 p-6">
              <Music className="h-10 w-10 text-cyan-400" />
              <div className="text-center text-sm font-semibold">{file.originalFilename}</div>
              <audio controls src={activeState.url} className="w-full" />
            </div>
          )}

          {activeState.kind === 'video' && (
            <div className="flex items-center justify-center">
              <video
                controls
                src={activeState.url}
                className="max-h-[75vh] w-full rounded-xl bg-black"
              />
            </div>
          )}

          {activeState.kind === 'text' && activeState.language === 'csv' && !csvRawMode ? (
            <div className="overflow-auto rounded-xl border border-slate-800 bg-slate-900">
              {csvRows.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">খালি CSV ফাইল।</div>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-slate-800 text-slate-200">
                    <tr>
                      <th className="border-b border-r border-slate-700 px-2.5 py-1.5 font-mono text-[10px] text-slate-400">
                        #
                      </th>
                      {csvRows[0].map((col, idx) => (
                        <th
                          key={idx}
                          className="border-b border-r border-slate-700 px-3 py-1.5 font-semibold"
                        >
                          {col || `Col ${idx + 1}`}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {csvRows.slice(1).map((row, rIdx) => (
                      <tr key={rIdx} className="odd:bg-slate-900 even:bg-slate-900/50 hover:bg-slate-800/60">
                        <td className="border-b border-r border-slate-800 px-2.5 py-1.5 font-mono text-[10px] text-slate-500">
                          {rIdx + 1}
                        </td>
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="max-w-[260px] truncate border-b border-r border-slate-800 px-3 py-1.5 text-slate-200"
                            title={cell}
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ) : activeState.kind === 'text' ? (
            <pre className="max-h-[74vh] overflow-auto rounded-xl border border-slate-800 bg-slate-900 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-slate-100">
              {activeState.text || '(Empty file)'}
            </pre>
          ) : null}

          {activeState.kind === 'office' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900 px-4 py-2.5 text-xs">
                <span className="font-semibold text-teal-300">{activeState.label}</span>
                <span className="text-slate-400">{activeState.entries.length} টি ভেতরের উপাদান</span>
              </div>

              {activeState.tableRows.length > 0 && (
                <div className="overflow-auto rounded-xl border border-slate-800 bg-slate-900">
                  <table className="w-full border-collapse text-left text-xs">
                    <tbody>
                      {activeState.tableRows.map((row, rIdx) => (
                        <tr
                          key={rIdx}
                          className={
                            rIdx === 0
                              ? 'bg-slate-800 font-semibold text-slate-100'
                              : 'odd:bg-slate-900 even:bg-slate-900/60'
                          }
                        >
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="border-b border-r border-slate-800 px-3 py-1.5 text-slate-200"
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {activeState.paragraphs.length > 0 ? (
                <div className="max-h-[62vh] space-y-2 overflow-auto rounded-xl border border-slate-800 bg-slate-900 p-5 text-sm leading-relaxed text-slate-100">
                  {activeState.paragraphs.map((p, idx) => (
                    <p key={idx} className="whitespace-pre-wrap">
                      {p}
                    </p>
                  ))}
                </div>
              ) : activeState.tableRows.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 text-center text-xs text-slate-300">
                  এই ডকুমেন্ট থেকে পাঠযোগ্য টেক্সট পাওয়া যায়নি। প্রয়োজন হলে ডাউনলোড বাটনে ক্লিক করুন।
                </div>
              ) : null}
            </div>
          )}

          {activeState.kind === 'zip' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 px-4 py-2.5 text-xs">
                <span className="font-semibold text-amber-300">
                  ZIP আর্কাইভের ভেতরের ফাইলসমূহ ({activeState.entries.filter((e) => !e.isDirectory).length} টি ফাইল)
                </span>
                <span className="text-[11px] text-slate-400">
                  যেকোনো ছবি, PDF বা টেক্সট ফাইলে ক্লিক করে ভেতরেই দেখুন
                </span>
              </div>
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
                <div className="divide-y divide-slate-800">
                  {activeState.entries.map((entry, idx) => {
                    const ext = getFileExtension(entry.name);
                    const previewable =
                      !entry.isDirectory &&
                      ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.pdf', '.txt', '.md', '.csv', '.json', '.jsx', '.xml'].includes(ext);
                    return (
                      <div
                        key={`${entry.name}-${idx}`}
                        className="flex items-center justify-between gap-3 px-4 py-2 text-xs hover:bg-slate-800/50"
                      >
                        <div className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-200">
                          {entry.name}
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5">
                          {!entry.isDirectory && (
                            <span className="text-[11px] tabular-nums text-slate-400">
                              {formatFileSize(entry.uncompressedSize)}
                            </span>
                          )}
                          {previewable && (
                            <button
                              type="button"
                              onClick={() => void handleOpenZipEntry(entry, activeState.rawBytes)}
                              className="hb-btn-anim inline-flex h-6 items-center gap-1 rounded bg-gradient-to-r from-teal-600 to-emerald-600 px-2 text-[11px] font-semibold text-white hover:from-teal-500 hover:to-emerald-500"
                            >
                              <Eye className="h-3 w-3" />
                              <span>দেখুন</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {activeState.kind === 'binary' && (
            <div className="mx-auto my-8 max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 text-center">
              <div className="mx-auto mb-3 flex justify-center">
                <LiveFileTypeBadge filename={file.originalFilename} mimeType={file.mimeType} />
              </div>
              <div className="text-sm font-semibold text-white">{file.originalFilename}</div>
              <div className="mt-1 text-xs text-slate-400">
                ফরম্যাট: {activeState.ext.toUpperCase()} · সাইজ: {formatFileSize(file.sizeBytes)}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-300">
                এই বিশেষ ডিজাইন/বাইনারি ফরম্যাটটি ব্রাউজারে সরাসরি রেন্ডার হয় না (যেমন .psd/.eps ফাইল)। নিচের বাটনে ক্লিক করে ডাউনলোড করে আপনার অ্যাপে খুলতে পারবেন।
              </p>
              <button
                type="button"
                onClick={() => onDownload(file)}
                className="hb-btn-anim mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500"
              >
                <Download className="h-4 w-4" />
                <span>ডাউনলোড করুন</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
