import { CHUNK_SIZE, mediaTypes } from '../editorial/media-types.mjs';

export function uploadType(file) {
  if (mediaTypes.has(file.type)) return file.type;
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'jpeg') return 'image/jpeg';
  return [...mediaTypes].find(([, format]) => format.extension === extension)?.[0];
}

export function checkFile(file, type, kind) {
  const format = mediaTypes.get(type);
  if (!format || format.kind !== kind) {
    throw new Error(kind === 'image' ? 'Choose a JPEG, PNG, WebP, or GIF image.' : 'Choose an MP4 or WebM video.');
  }
  if (file.size < 12 || file.size > format.limit) {
    throw new Error(`${kind === 'image' ? 'Images' : 'Videos'} must be at most ${format.limit / (1024 * 1024)} MB.`);
  }
}

async function uploadRequest(path, options) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response;
    try {
      response = await fetch(`/api/editorial${path}`, options);
    } catch (error) {
      if (attempt === 0 && !options.signal?.aborted) continue;
      throw error;
    }
    if (response.status >= 500 && attempt === 0) continue;
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error?.message || 'The file could not be uploaded.');
    return data;
  }
}

export async function uploadFile({ story, file, type, signal, progress }) {
  const id = crypto.randomUUID();
  await uploadRequest(`/stories/${story}/media`, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, type, size: file.size }),
  });
  for (let offset = 0; offset < file.size; offset += CHUNK_SIZE) {
    const end = Math.min(offset + CHUNK_SIZE, file.size);
    await uploadRequest(`/media/${id}/chunks/${offset / CHUNK_SIZE}`, {
      method: 'PUT', signal, headers: { 'Content-Type': 'application/octet-stream' }, body: file.slice(offset, end),
    });
    progress?.(end, file.size);
  }
  const { url } = await uploadRequest(`/media/${id}/complete`, { method: 'POST', signal });
  return url;
}
