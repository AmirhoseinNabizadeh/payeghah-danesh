import { randomUUID } from 'node:crypto';

const MiB = 1024 * 1024;
export const maxFileBytes = 12 * MiB;
export const maxArticleMediaBytes = 24 * MiB;
export const maxMediaItems = 12;

const kinds = {
  image: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
  audio: ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm', 'audio/mp4'],
  video: ['video/mp4', 'video/webm', 'video/ogg'],
  link: [],
};
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export function publicUrl(value, httpsOnly = false) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const url = new URL(value.trim());
    if (url.username || url.password) return null;
    if (url.protocol === 'https:' || (!httpsOnly && url.protocol === 'http:')) return url.href;
  } catch {
    return null;
  }
  return null;
}

function matchesFile(type, data) {
  const starts = (hex) => data.subarray(0, hex.length / 2).toString('hex') === hex;
  const at = (offset, value) => data.subarray(offset, offset + value.length).toString('ascii') === value;
  switch (type) {
    case 'image/jpeg': return starts('ffd8ff');
    case 'image/png': return starts('89504e470d0a1a0a');
    case 'image/gif': return at(0, 'GIF87a') || at(0, 'GIF89a');
    case 'image/webp': return at(0, 'RIFF') && at(8, 'WEBP');
    case 'audio/mpeg': return at(0, 'ID3') || (data[0] === 255 && (data[1] & 224) === 224);
    case 'audio/wav':
    case 'audio/x-wav': return at(0, 'RIFF') && at(8, 'WAVE');
    case 'audio/ogg':
    case 'video/ogg': return at(0, 'OggS');
    case 'audio/webm':
    case 'video/webm': return starts('1a45dfa3');
    case 'audio/mp4':
    case 'video/mp4': return at(4, 'ftyp');
    default: return false;
  }
}

export async function readMedia(items, form) {
  if (!Array.isArray(items) || items.length > maxMediaItems) return null;
  const media = [];
  const uploads = [];
  let bytes = 0;
  for (const [index, item] of items.entries()) {
    if (!item || !Object.hasOwn(kinds, item.kind) || typeof item.label !== 'string' || item.label.length > 160) return null;
    const { kind } = item;
    const label = item.label.trim();
    const file = form?.get('file-' + index);
    if (file instanceof File && file.size > 0) {
      bytes += file.size;
      if (!kinds[kind].includes(file.type) || file.size > maxFileBytes || bytes > maxArticleMediaBytes) return null;
      const data = Buffer.from(await file.arrayBuffer());
      if (!matchesFile(file.type, data)) return null;
      const id = randomUUID();
      uploads.push({ id, type: file.type, data });
      media.push({ kind, label, fileId: id });
    } else if (typeof item.fileId === 'string' && idPattern.test(item.fileId) && kind !== 'link') {
      media.push({ kind, label, fileId: item.fileId });
    } else {
      const url = publicUrl(item.url, kind !== 'link');
      if (!url) return null;
      media.push({ kind, label, url });
    }
  }
  return { media, uploads };
}

export function mediaResponse(request, file) {
  const size = file.data.length;
  let start = 0;
  let end = size - 1;
  const headers = {
    'Accept-Ranges': 'bytes',
    'Content-Type': file.type,
    'Cache-Control': 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  };
  const range = request.headers.get('Range');
  if (range) {
    const match = range.match(/^bytes=(\d*)-(\d*)$/);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2]) {
      start = Math.max(0, size - Number(match[2]));
    } else {
      start = size;
    }
    if (start >= size || start > end) {
      headers['Content-Range'] = 'bytes */' + size;
      return new Response(null, { status: 416, headers });
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(end - start + 1);
  const body = request.method === 'HEAD' ? null : file.data.subarray(start, end + 1);
  return new Response(body, { status: range ? 206 : 200, headers });
}
