import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { workflows } from './workflows.mjs';

test('MCP clients can discover and read role-specific newsroom workflows over stdio', { timeout: 15000 }, async () => {
  const client = new Client({ name: 'newsroom-verification', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('./server.mjs', import.meta.url))],
  });
  try {
    await client.connect(transport);
    assert.match(client.getInstructions(), /scoped newsroom credential/);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), ['import_document', 'newsroom_workflow', 'submit_for_review']);
    assert.equal(tools.find(tool => tool.name === 'newsroom_workflow').annotations.readOnlyHint, true);
    assert.equal(tools.find(tool => tool.name === 'submit_for_review').annotations.readOnlyHint, false);

    const { resources } = await client.listResources();
    assert.deepEqual(resources.map(resource => resource.uri), ['newsroom://guide']);
    const { contents } = await client.readResource({ uri: 'newsroom://guide' });
    assert.match(contents[0].text, /manage_staff/);

    const call = args => client.callTool({ name: 'newsroom_workflow', arguments: args });
    const directory = await call({});
    assert.equal(directory.content[0].text, contents[0].text);
    for (const [workflow, { name, url, access, check }] of Object.entries(workflows)) {
      const response = await call({ workflow });
      assert.ok(!response.isError);
      const { text } = response.content[0];
      for (const part of [name, url, access, check]) assert.ok(text.includes(part));
    }

    let invalid;
    try {
      invalid = await call({ workflow: 'direct_api_request' });
    } catch (error) {
      assert.match(error.message, /invalid/i);
    }
    assert.ok(invalid === undefined || invalid.isError === true);
    const publishing = await call({ workflow: 'publish' });
    assert.match(publishing.content[0].text, /Ready to publish/);
    assert.match(publishing.content[0].text, /public article loads/);
  } finally {
    await client.close();
  }
});
