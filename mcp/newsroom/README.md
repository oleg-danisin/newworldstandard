# New World Standard newsroom MCP

This local MCP connects agents to the New World Standard newsroom. It provides two authenticated actions and a reference guide.

| Tool | What it does |
| --- | --- |
| `import_document` | Converts an authorized local `.docx` into a private draft. Takes the absolute file path, headline, deck, byline, and optional section. Returns the story ID, saved version, and newsroom URL. |
| `submit_for_review` | Takes a story ID and saved version. Moves the draft to **In review** when the account has access and the version matches. |
| `newsroom_workflow` | Looks up instructions for staff workflows, including publishing, tags, and subscribers. The same directory is available at `newsroom://guide`. |

The action tools communicate directly with the newsroom API. Writers can create and submit their own drafts. Editors and super users can submit drafts they can access. Agent credentials are limited to Word import and review submission.

Word import carries supported formatting and embedded images into the normal story storage. The title and deck fields replace matching opening paragraphs so they appear once. Repeating an import with the same document and metadata returns the original story. Use `copy_label` only for a requested separate copy. Submission uses the version returned by import. A conflicting edit leaves the draft in its current state.

## Connect in Codex

Use Node.js 22.12 or later. From the site checkout, install the site and MCP dependencies. For a new Codex workstation, register the entry point.

```sh
npm ci
npm --prefix mcp/newsroom ci --ignore-scripts
codex mcp add new-world-standard -- "$(command -v node)" "$PWD/mcp/newsroom/server.mjs"
```

The CLI registration is shared by local Codex clients. To scope the server to a trusted project, add the entry to its `.codex/config.toml` with absolute paths. [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)

```toml
[mcp_servers.new-world-standard]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/site/mcp/newsroom/server.mjs"]
```

For another local MCP client, use the same command and arguments with STDIO transport.

## Authorize the action tools

After the deployment and D1 migration, run the credential command from the site checkout. Sign in with your own newsroom account at the terminal prompt. The command masks the password, exchanges the resulting staff session for a seven-day agent credential, and saves that credential in a private file. The MCP reads the file when you call a write tool.

```sh
node mcp/newsroom/credentials.mjs issue "Codex newsroom"
node mcp/newsroom/credentials.mjs list
node mcp/newsroom/credentials.mjs revoke <credential-id>
```

For managed agents, supply a newsroom agent credential using the host’s secret injection and forward `NEWSROOM_MCP_TOKEN` to this server. Use a separate credential per agent or workstation when you need independent revocation. Keep credentials out of tool arguments, chat, commits, and logs. Revocation immediately blocks new operations. Suspending a staff account also removes its credentials.

Try “Import this Word document with the supplied headline, deck, and byline. Submit the saved version for review and give me its newsroom link.” The tool response identifies the resulting story and status.

## Verify

```sh
npm --prefix mcp/newsroom test
```

The tests launch the MCP over STDIO and connect to an isolated newsroom fixture. They verify discovery, Word formatting and embedded image import, review queue insertion, retry behavior, permissions, and token revocation and expiry. Update [workflows.mjs](workflows.mjs) when newsroom controls or permissions change. [MCP TypeScript SDK STDIO transport](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/stdio.md)
