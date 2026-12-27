# Editorial backend

Open `/admin/` to sign in. A writer can save private drafts, preview the saved article in the site template, submit it for review, and see any requested changes. An editor can access all stories, return them to draft with a note, approve them, and send approved stories to the production build. Approving and publishing are separate actions.

Editors land on **Editor dashboard**. Open **In review** to read a submission, request changes, or approve it. Open **Ready to publish** to publish an approved story or retry an interrupted publication. The **Dashboard** button above an open story returns to the queues.

Write or paste formatted copy into the article canvas. The toolbar changes headings, emphasis, lists, quotes, links, images, video, and tables directly on the page. A draft starts autosaving once it has a headline. Use **Save draft** or **⌘S / Ctrl+S** to save immediately. Previously saved Markdown drafts open as formatted documents and are saved as rich text after editing.

- **Import Word** accepts `.docx` files up to 12 MB. It brings in headings, emphasis, lists, quotes, links, tables, and supported embedded images. Choose whether to append the document or replace the body. Word page layout and custom typography are adapted to the article template. Save an older `.doc` as `.docx` before importing it.
- **Insert image** and **Choose a cover image** accept JPEG, PNG, WebP, and GIF up to 4 MB per file. The same dialog can pick an image from the existing site library. **Insert video** accepts MP4 and WebM up to 16 MB per clip. A story can include up to 20 uploaded files totaling 36 MB.
- Open **Search & discovery** in Story details to set a search title and description, link an author profile, describe the cover image, and add takeaways or sources. Each field has a help tip. The search preview follows the current headline and deck when the optional search fields are blank. [Search and AI discovery guide](search-discovery.md)
- Open **Choose tags** in Story details to select up to 12 topics for a draft. Editors can use **Manage tags** to create a tag, update its name and public description, or archive it. A tag keeps its public URL when its name changes. Archived tags stay on articles already using them.

Drafts and review notes live in the private Cloudflare D1 newsroom database. Each save checks the version the user last loaded. The dashboard prompts the user to reload when another staff member saves first. A publish attempt freezes the approved text, date, and permalink so a retry can confirm or complete the same release. The dashboard reports when GitHub has accepted the article. Confirm the Cloudflare Pages deploy separately before sharing the link.

## Cloudflare Pages setup

The production domain builds the GitHub repository’s `main` branch. Pages runs `npm run build` and publishes `dist`. Use Node.js 22.12 or later and enable `nodejs_compat` for Pages Functions.

Apply [the SQL schema](../cloudflare/schema.sql) to a D1 database and bind it to Pages as `NEWSROOM_DB`. Use separate databases and secrets if you enable the API for previews. Configure the following Pages runtime variables in the intended environment.

| Variable | Value |
| --- | --- |
| `NEWSROOM_AUTH_SECRET` | Random session signing secret. Store this as an encrypted variable. |
| `NEWSROOM_ORIGIN` | Canonical public origin used in account email links |
| `NEWSROOM_CLOUDFLARE_ACCOUNT` | Cloudflare account ID |
| `NEWSROOM_EMAIL_FROM` | Address on an onboarded Cloudflare Email Sending domain |
| `NEWSROOM_EMAIL_TOKEN` | Cloudflare Email Sending API token. Store this as an encrypted variable. |
| `EDITORIAL_GITHUB_REPO` | Repository in `owner/name` form |
| `EDITORIAL_GITHUB_BRANCH` | Branch connected to the public Pages deployment |
| `EDITORIAL_GITHUB_TOKEN` | Repository-scoped GitHub token with Contents read/write. Store this as an encrypted variable. |

Publishing and shared tag edits write to the configured branch. Configure repository rules to allow the newsroom’s authorized publishing account to write to that branch.

## Staff accounts and subscribers

Super users can open **Manage staff** from the Editor dashboard to invite staff, change their role, grant editors subscriber access, or suspend and restore access. Writers work on their own drafts. Editors can review and publish shared work and manage tags. Super users have all newsroom permissions, including staff and subscriber management. A super user needs another super user to change their own access.

Invited staff set their own passwords using an emailed link that expires after one hour. The Cloudflare Free plan needs a verified destination address for each recipient. After verifying the address, use **Resend invitation** on the pending account if needed. View **Recent access changes** to see who invited staff or changed their access. Suspending access closes sessions and invalidates outstanding invitation and reset links. Existing stories stay in the newsroom.

For an existing D1 deployment, apply the idempotent newsroom schema before deploying staff management. Bootstrap the initial super user through the production D1 console by adding an active `staff_access` record with role `superuser` for the confirmed staff account. Staff access controls use that record when it exists and the original staff roles when it does not.

Authorized editors can open **Subscribers** to look up email addresses, record opt-outs, and export a CSV of subscribed addresses. The public form records explicit consent and its timestamp in D1. Repeated signups preserve the original entry and any recorded opt-out. The form uses single opt-in and saves addresses for later newsletter delivery.

## Publishing details

- The backend creates `articles/<slug>/index.md` on the configured branch. Rich-text articles store sanitized HTML in the document body and show as formatted articles on the site. The build generates the public article, homepage listing and sitemap entry. Published slugs stay fixed and the existing hand-built article keeps its URL.
- Uploaded media lives in private D1 storage. The article and its referenced files enter the publication branch in a single commit. The public build serves the files from the article's `media/` directory. For a correction, update the published source through repository review. To withdraw a release, revert or remove its published source and redeploy.
- Tag changes save the shared catalog at `taxonomy/tags.json` using the same publishing repository credentials. The next site build generates clickable article tags, topic archives, and sitemap entries. Readers can browse populated topics at `/tags/`. New topics get a public listing when their first tagged article is published.
- The old `testy-article.md` is tagged `draft: true` so enabling article generation does not release it. It was already committed to the public repository before this backend was built. Keep all new unpublished copy in `/admin/`.

## Local verification

The [newsroom MCP](../mcp/newsroom/README.md) can import Word documents into private drafts and submit saved versions for review using a scoped staff credential. Apply the updated SQL schema before deploying the automation endpoints. The additive tables track agent credentials and images awaiting draft creation.

Use Node.js 22.12 or newer. Run `npm ci`, `npm test` and `npm run build` from the checkout. The tests use simulated accounts and a simulated GitHub response. Use Wrangler Pages Dev with a local D1 database for full local testing. Use a preview with separate bindings to check the deployment before switching production.
