import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import article from '../../editorial/article.cjs';
import { importDocument, submitForReview } from './import-word.mjs';
import { formatWorkflow, operatingInstructions, overview, workflows } from './workflows.mjs';

const mimeType = 'text/markdown';
const toolName = 'newsroom_workflow';
const { CATEGORIES } = article;
const writeAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };

function execute(action) {
  return async (input, context) => {
    try {
      const story = await action(input, context.signal);
      return {
        structuredContent: { story },
        content: [{ type: 'text', text: JSON.stringify({ story }) }],
      };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
  };
}

serveStdio(() => {
  const server = new McpServer({
    name: 'new-world-standard-newsroom',
    version: '1.0.0',
  }, { instructions: operatingInstructions });

  server.registerResource('newsroom-guide', 'newsroom://guide', {
    title: 'New World Standard newsroom guide',
    description: 'Newsroom roles, authorization, and the editorial workflow directory.',
    mimeType,
  }, async uri => ({
    contents: [{ uri: uri.href, mimeType, text: overview() }],
  }));

  server.registerTool(toolName, {
    title: 'Look up a newsroom workflow',
    description: 'Get exact browser controls, required staff access, and verification steps for a New World Standard editorial workflow. Returns instructions without accessing newsroom records or taking actions. Omit workflow to see the directory.',
    inputSchema: z.strictObject({
      workflow: z.enum(Object.keys(workflows)).optional().describe('The newsroom workflow to look up.'),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ workflow }) => ({
    content: [{
      type: 'text',
      text: workflow ? `${operatingInstructions}\n\n${formatWorkflow(workflows[workflow])}` : overview(),
    }],
  }));

  server.registerTool('import_document', {
    title: 'Import a Word document as a private draft',
    description: 'Import a user-authorized local .docx into a new private newsroom draft, including supported formatting and embedded images. Use only the file and article metadata supplied or confirmed by the user. Repeating the same document, metadata, and copy label returns the same draft. Returns its URL, ID, and saved version. Submission is a separate action.',
    inputSchema: z.strictObject({
      path: z.string().min(1).max(4096).describe('Absolute path to the authorized local .docx file.'),
      title: z.string().trim().min(1).max(180).describe('Article headline.'),
      deck: z.string().trim().min(1).max(600).describe('Short article summary.'),
      byline: z.string().trim().min(1).max(120).describe('Article author credit.'),
      section: z.enum(CATEGORIES).default('Ideas').describe('Newsroom section.'),
      copy_label: z.string().trim().min(1).max(80).optional().describe('Use only when the user requests a separate draft from identical input.'),
    }),
    annotations: writeAnnotations,
  }, execute(importDocument));

  server.registerTool('submit_for_review', {
    title: 'Submit a saved draft for review',
    description: 'Move the identified draft to the newsroom In review queue when the user has authorized submission. Send the story ID and saved version returned by import_document or supplied by the user. A writer can submit their own drafts. Editors and super users can submit drafts they can access.',
    inputSchema: z.strictObject({
      story_id: z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/).describe('ID of the draft to submit.'),
      version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).describe('Version last saved or reviewed.'),
    }),
    annotations: writeAnnotations,
  }, execute(submitForReview));

  return server;
}, { onerror: error => console.error('Newsroom MCP transport error:', error.message) });
