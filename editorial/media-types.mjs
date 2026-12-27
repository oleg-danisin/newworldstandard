const MiB = 1024 * 1024;

export const CHUNK_SIZE = MiB;
export const WORD_LIMIT = 12 * MiB;
export const STORY_MEDIA_LIMIT = 36 * MiB;
export const MEDIA_COUNT_LIMIT = 20;
export const MEDIA_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const mediaTypes = new Map([
  ['image/jpeg', { extension: 'jpg', kind: 'image', limit: 4 * MiB }],
  ['image/png', { extension: 'png', kind: 'image', limit: 4 * MiB }],
  ['image/webp', { extension: 'webp', kind: 'image', limit: 4 * MiB }],
  ['image/gif', { extension: 'gif', kind: 'image', limit: 4 * MiB }],
  ['video/mp4', { extension: 'mp4', kind: 'video', limit: 16 * MiB }],
  ['video/webm', { extension: 'webm', kind: 'video', limit: 16 * MiB }],
]);

export function privateMediaPath(id) {
  return `/api/editorial/media/${id}`;
}

export function privateMediaId(path) {
  if (!path?.startsWith('/api/editorial/media/')) return null;
  const id = path.slice('/api/editorial/media/'.length);
  return MEDIA_ID.test(id) ? id : null;
}
