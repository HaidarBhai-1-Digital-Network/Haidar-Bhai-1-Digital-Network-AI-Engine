import path from 'node:path';

export interface InspectedResourceFile {
  fileName: string;
  detectedCategory: 'zip_package' | 'pdf_guide' | 'organization_tool';
  fileStructure: string;
  extractedSummary: string;
}

/**
 * Pure-Node ZIP Central Directory parser (no external dependencies).
 * Inspects entry names safely without extracting or executing any contents.
 */
function listZipEntriesFromBuffer(buf: Buffer): string[] {
  // Locate End of Central Directory record (signature 0x06054b50)
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return [];

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);
  if (centralDirOffset >= buf.length) return [];

  const entries: string[] = [];
  let cursor = centralDirOffset;
  const maxItems = Math.min(totalEntries, 150);

  for (let i = 0; i < maxItems && cursor + 46 <= buf.length; i++) {
    if (
      buf[cursor] !== 0x50 ||
      buf[cursor + 1] !== 0x4b ||
      buf[cursor + 2] !== 0x01 ||
      buf[cursor + 3] !== 0x02
    ) {
      break;
    }
    const flags = buf.readUInt16LE(cursor + 8);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buf.length) break;

    const encoding = (flags & 0x0800) !== 0 ? 'utf8' : 'latin1';
    const rawName = buf.subarray(nameStart, nameEnd).toString(encoding).replace(/\\/g, '/');
    // Normalize any traversal segments for safe display only
    const safeName = rawName.replace(/^(\.\.\/)+/, '').trim();
    if (safeName && !safeName.startsWith('__MACOSX/')) {
      entries.push(safeName);
    }

    cursor = nameEnd + extraLen + commentLen;
  }

  return entries;
}

export function inspectUploadedResourceFile(
  fileName: string,
  base64Content: string
): InspectedResourceFile {
  const safeName = path.basename(fileName || 'uploaded-resource');
  const ext = path.extname(safeName).toLowerCase();
  const cleanB64 = base64Content.includes(',') ? base64Content.split(',')[1] : base64Content;
  const buf = Buffer.from(cleanB64, 'base64');

  if (ext === '.zip') {
    const entries = listZipEntriesFromBuffer(buf);
    const structure =
      entries.length > 0
        ? entries.join('\n')
        : 'ZIP archive recognized (encrypted or empty central directory).';
    const hasExe = entries.some((e) => /\.(exe|msi)$/i.test(e));
    const hasScript = entries.some((e) => /\.(jsx|js|bat|ps1|py)$/i.test(e));
    const hasReadme = entries.find((e) => /readme|guide|instruction|manual/i.test(e));
    const hasPdf = entries.find((e) => /\.pdf$/i.test(e));

    const notes: string[] = [
      `Archive "${safeName}" contains ${entries.length} inspected entries.`,
    ];
    if (hasReadme) notes.push(`Documentation file detected: ${hasReadme}`);
    if (hasPdf) notes.push(`PDF guide detected: ${hasPdf}`);
    if (hasScript) notes.push('Script files detected (inspect purpose before running).');
    if (hasExe) notes.push('Executable/installer file detected inside extracted folder.');

    return {
      fileName: safeName,
      detectedCategory: 'zip_package',
      fileStructure: structure,
      extractedSummary: notes.join(' '),
    };
  }

  if (ext === '.pdf') {
    const isPdfHeader = buf.subarray(0, 5).toString('latin1') === '%PDF-';
    return {
      fileName: safeName,
      detectedCategory: 'pdf_guide',
      fileStructure: safeName,
      extractedSummary: isPdfHeader
        ? `Verified PDF document (${Math.round(buf.length / 1024)} KB). Add or refine key usage notes below for AI student support.`
        : `Document "${safeName}" (${Math.round(buf.length / 1024)} KB) attached.`,
    };
  }

  // Plain-text documentation or script (.txt, .md, .jsx, .js, .json)
  const text = buf.subarray(0, 24000).toString('utf8').replace(/\0/g, '').trim();
  return {
    fileName: safeName,
    detectedCategory: 'organization_tool',
    fileStructure: safeName,
    extractedSummary: text.slice(0, 4000),
  };
}
