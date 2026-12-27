export const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' };

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function fail(status, message) {
  throw new RequestError(status, message);
}

export function json(data, status = 200) {
  return Response.json(data, { status, headers: PRIVATE_HEADERS });
}

export async function readBytes(request, maximum) {
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'A request body is required.');
  const chunks = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maximum) {
      await reader.cancel();
      fail(413, 'The request is too large.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, length);
}

export async function readInput(request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    fail(415, 'Send an application/json request.');
  }
  const bytes = await readBytes(request, 512_000);
  try {
    const input = JSON.parse(bytes.toString('utf8'));
    if (input && typeof input === 'object' && !Array.isArray(input)) return input;
  } catch {
    // Use the same response for malformed JSON and unsupported input shapes.
  }
  fail(400, 'A JSON object is required.');
}
