import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const production = 'https://newworldstandard.com';
const agentToken = /^nws_agent_[A-Za-z0-9_-]{43}$/;
export const credentialFile = process.env.NEWSROOM_MCP_CREDENTIAL_FILE
  || join(homedir(), '.config', 'new-world-standard', 'newsroom-agent.json');

export function newsroomOrigin() {
  const url = new URL(process.env.NEWSROOM_MCP_ORIGIN || production);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.protocol === 'http:';
  if ((url.origin !== production && !loopback) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use the New World Standard origin or an HTTP loopback origin for local testing.');
  }
  return url.origin;
}

export async function readCredential() {
  let file;
  try {
    file = await open(credentialFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 2048 || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077)))) {
      throw new Error('Store the agent credential in a private file owned by this user.');
    }
    const data = Buffer.alloc(2049);
    const { bytesRead } = await file.read(data, 0, data.length, 0);
    if (bytesRead > 2048) throw new Error('The agent credential file is invalid.');
    const credential = JSON.parse(data.subarray(0, bytesRead).toString('utf8'));
    if (!agentToken.test(credential?.token ?? '') || typeof credential.id !== 'string'
      || !Number.isSafeInteger(credential.expiresAt) || credential.origin !== newsroomOrigin()) {
      throw new Error('The agent credential file is invalid for this newsroom origin.');
    }
    return credential;
  } finally {
    await file.close();
  }
}

export async function agentCredential() {
  const configured = process.env.NEWSROOM_MCP_TOKEN;
  if (configured && agentToken.test(configured)) return configured;
  if (configured) throw new Error('NEWSROOM_MCP_TOKEN is not a valid newsroom agent credential.');
  const local = await readCredential();
  if (!local || local.expiresAt <= Math.floor(Date.now() / 1000)) {
    throw new Error('Set up a newsroom agent credential using the local credentials command before calling this tool.');
  }
  return local.token;
}

export async function newsroomRequest(path, { method = 'GET', token, cookie, body, type = 'application/json', signal } = {}) {
  const origin = newsroomOrigin();
  const response = await fetch(origin + '/api/editorial' + path, {
    method,
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
    headers: {
      Accept: 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(cookie && { Cookie: cookie }),
      ...(method !== 'GET' && { Origin: origin }),
      ...(body !== undefined && { 'Content-Type': type }),
    },
    ...(body !== undefined && { body: type === 'application/json' ? JSON.stringify(body) : body }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const error = new Error(data?.error?.message || `The newsroom request failed (HTTP ${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return { data, headers: response.headers };
}
