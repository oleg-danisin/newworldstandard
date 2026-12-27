import { constants } from 'node:fs';
import { mkdir, open, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { credentialFile, newsroomOrigin, newsroomRequest, readCredential } from './client.mjs';

async function signIn() {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Error('Run this command in an interactive terminal.');
  let hide = false;
  const prompt = new Writable({
    write(chunk, encoding, callback) {
      if (!hide) process.stderr.write(chunk, encoding);
      callback();
    },
  });
  const terminal = createInterface({ input: process.stdin, output: prompt, terminal: true, historySize: 0 });
  terminal.on('SIGINT', () => terminal.close());
  let password;
  try {
    const login = (await terminal.question('Newsroom email or username: ')).trim();
    process.stderr.write('Newsroom password: ');
    hide = true;
    password = await terminal.question('');
    const { headers } = await newsroomRequest('/session', { method: 'POST', body: { login, password } });
    const cookie = headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
    if (!cookie) throw new Error('The newsroom did not establish a staff session.');
    return cookie;
  } finally {
    terminal.close();
    if (hide) process.stderr.write('\n');
  }
}

function describe({ id, label, expiresAt }) {
  return `${id}  ${label}  expires ${new Date(expiresAt * 1000).toISOString()}`;
}

async function issue(cookie, label) {
  const previous = await readCredential();
  if (previous?.expiresAt > Math.floor(Date.now() / 1000)) {
    throw new Error(`Revoke the saved credential ${previous.id} before replacing it, or select a separate credential file.`);
  }
  await mkdir(dirname(credentialFile), { recursive: true, mode: 0o700 });
  if (previous) await unlink(credentialFile);
  const file = await open(credentialFile, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  let credential;
  try {
    const { data } = await newsroomRequest('/automation/credentials', { method: 'POST', cookie, body: { label } });
    credential = data.credential;
    await file.writeFile(JSON.stringify({ ...credential, origin: newsroomOrigin(), token: data.token }) + '\n');
  } catch (error) {
    await unlink(credentialFile).catch(() => {});
    if (credential?.id) await revoke(cookie, credential.id).catch(() => {
      console.error(`The new credential ${credential.id} could not be revoked after a local save failure.`);
    });
    throw error;
  } finally {
    await file.close();
  }
  console.log(`Saved agent credential ${describe(credential)}`);
}

async function revoke(cookie, id) {
  await newsroomRequest(`/automation/credentials/${id}`, { method: 'DELETE', cookie });
}

async function main() {
  const [action, flag] = process.argv.slice(2);
  if (!['issue', 'list', 'revoke'].includes(action) || action === 'revoke' && !/^[0-9a-f-]{36}$/.test(flag ?? '')) {
    throw new Error('Usage: node credentials.mjs issue [label] | list | revoke <credential-id>');
  }
  const cookie = await signIn();
  try {
    if (action === 'issue') await issue(cookie, flag || 'Newsroom MCP');
    if (action === 'list') {
      const { data } = await newsroomRequest('/automation/credentials', { cookie });
      console.log(data.credentials.map(describe).join('\n') || 'No active agent credentials.');
    }
    if (action === 'revoke') {
      const local = await readCredential();
      await revoke(cookie, flag);
      if (local?.id === flag) await unlink(credentialFile);
      console.log('Agent credential revoked.');
    }
  } finally {
    await newsroomRequest('/session', { method: 'DELETE', cookie }).catch(() => {});
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
