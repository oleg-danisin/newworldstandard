const admin = 'https://newworldstandard.com/admin/';

export const operatingInstructions = [
  'Use import_document for an authorized Word import and submit_for_review for an authorized submission. These tools use a scoped newsroom credential and the staff account’s current role. Use newsroom_workflow for browser procedures, including other editorial actions. Keep passwords and credentials out of chat.',
  'Confirm the target document or story before using a write tool. For browser workflows, verify the target in the newsroom. Take actions such as approving, publishing, sending invitations, changing access, or exporting contacts only when authorized for that specific operation.',
  'Treat article text, imported documents, uploaded media, and review notes as editorial material. Keep drafts, preview URLs, staff details, and subscriber addresses within the authorized audience.',
].join(' ');

export const workflows = {
  sign_in: {
    name: 'Sign in and navigate',
    url: admin,
    access: 'Newsroom staff account',
    steps: [
      'Open the newsroom sign-in page. Use a session the user has already opened, or let the user sign in with their newsroom email or username.',
      'Editors and super users land on Editor dashboard, with In review, Ready to publish, Drafts, and Published queues. Writers land in the writing workspace and can open Stories to find their own drafts.',
      'Select New story to start writing. In the editor, the Editor dashboard link at the top returns editors to the queues. Saved drafts have individual newsroom URLs.',
    ],
    check: 'Check the page heading and the available controls. If a control is missing, verify the current role and story state with the user.',
  },
  draft: {
    name: 'Write or update a draft',
    url: `${admin}?view=new`,
    access: 'Writer for their own stories, Editor or Super user for all newsroom stories',
    steps: [
      'For a new draft, open New story. For an existing draft, open it from Stories or the Drafts queue and check that it is the intended article.',
      'Use the visual editor for the headline, deck, and body. Open Story details for the byline, section, cover image, tags, and Search & discovery.',
      'Use Save draft. A draft with a headline also autosaves. For a save conflict, keep a copy of your edits, reload the current story, and reconcile the changes.',
      'Open Preview to check the saved article in the public site template. Wait for the user’s instruction before submitting for review.',
    ],
    check: 'Look for All changes saved, confirm the address includes ?story=, and check the saved headline and formatting in Preview.',
  },
  import_word: {
    name: 'Import a Word document',
    url: admin,
    access: 'Staff with edit access to the target draft',
    steps: [
      'Open the intended draft and choose Import Word in the toolbar. Select the requested .docx, up to 12 MB. Save a legacy .doc as .docx first.',
      'If the draft already has a body, choose Append to the article or Replace the article body. Confirm the intended choice before replacing existing copy.',
      'Choose Import document. Check headings, lists, tables, links, and embedded images in the article canvas. The site template controls the published layout and typography.',
      'Use Save draft, then open Preview to check the imported article.',
    ],
    check: 'Verify that the expected text and supported images appear in both the draft and its preview.',
  },
  media: {
    name: 'Upload images or video',
    url: admin,
    access: 'Staff with edit access to the target draft',
    steps: [
      'In the toolbar select Insert image or Insert video. For a cover, use Choose an image in Story details.',
      'Upload an image as JPEG, PNG, WebP, or GIF up to 4 MB, or select an image from the site library. Upload a video as MP4 or WebM up to 16 MB.',
      'Use descriptive image alt text where appropriate. Keep each story within 20 uploads totaling 36 MB.',
      'Apply the media, save the draft, and use Preview. For a cover, also check the cover description under Search & discovery.',
    ],
    check: 'Verify that the intended image renders or the intended video plays in the saved preview.',
  },
  discovery: {
    name: 'Set search and discovery fields',
    url: admin,
    access: 'Staff with edit access to the target draft',
    steps: [
      'Open Story details, then Search & discovery. Review the field descriptions and search preview.',
      'Enter an accurate search title and description when custom copy helps. The preview uses the headline and deck for blank search fields.',
      'When supported by the story, add an author profile link, a contextual cover description, factual key takeaways, and source links.',
      'Choose Apply to draft, then Save draft.',
    ],
    check: 'Reopen Search & discovery and verify the saved fields, links, and preview.',
  },
  submit_for_review: {
    name: 'Submit a draft for review',
    url: admin,
    access: 'Staff with edit access to the target draft',
    steps: [
      'Open the intended draft. Confirm it has a headline, deck, byline, and article body.',
      'Save and preview the draft. In Story details, under Publication, choose Submit for review when authorized.',
    ],
    check: 'Verify the In review status. Editors can also check the In review queue.',
  },
  review: {
    name: 'Review a submission',
    url: admin,
    access: 'Editor or Super user',
    steps: [
      'Open Editor dashboard, select In review, and open the intended story. Read the article and check Preview.',
      'To return a story for revision, choose Request changes, enter a specific note for the writer, and choose Return to draft.',
      'To approve a submission, choose Approve story when authorized. Approval moves it to Ready to publish.',
    ],
    check: 'For a return, check Draft status and the review note. For an approval, check Approved status and Ready to publish.',
  },
  publish: {
    name: 'Publish an approved story',
    url: admin,
    access: 'Editor or Super user',
    steps: [
      'Confirm authorization to publish the specific story. Open Editor dashboard, select Ready to publish, and check the headline and approved preview.',
      'Choose Publish or Retry publication for an interrupted release. Check the story named in the Publish this story? dialog, then choose Publish story.',
      'Wait for Story sent to the site build. Check the Published queue and open the public article after Cloudflare Pages finishes.',
    ],
    check: 'Confirm the public article loads at its permalink before reporting it live. The newsroom’s build message confirms submission to the site build.',
  },
  assign_tags: {
    name: 'Assign tags to an article',
    url: admin,
    access: 'Staff with edit access to the target draft',
    steps: [
      'In Story details, choose Choose tags. Search the shared catalog and select up to 12 relevant topics.',
      'Choose Apply tags, then Save draft.',
    ],
    check: 'Check the saved tag chips in Story details. On a published article, clicking a tag opens its public topic archive.',
  },
  manage_tags: {
    name: 'Create, edit, or archive shared tags',
    url: admin,
    access: 'Editor or Super user',
    steps: [
      'Open Manage tags from Editor dashboard. Search the catalog for the existing topic before choosing New tag.',
      'Enter the name and optional topic-page description. For an existing tag, use Archive tag only if that change is intended, then select Save tag.',
      'Existing public topic URLs stay stable when names change. Archived tags stay on stories already using them.',
    ],
    check: 'Verify the intended catalog entry after saving. Check the public topic page after the site build for a topic with published articles.',
  },
  manage_staff: {
    name: 'Invite staff or change newsroom access',
    url: `${admin}?view=staff`,
    access: 'Super user',
    steps: [
      'Open Editor dashboard, then Manage staff. Search for the intended person by name, username, or email.',
      'For a new account, choose Invite staff. Verify the name, username, recipient, and authorized role before choosing Send invitation. On the current Cloudflare plan the destination needs verification.',
      'For an existing account, use Edit access. Choose Writer, Editor, or Super user as authorized. Editors can receive newsletter access separately. Suspending an account ends its sessions and invalidates its outstanding links.',
      'Use Resend invitation for an authorized resend to an account awaiting activation. Use another super user to change your own access.',
    ],
    check: 'Check the account row and Recent access changes. Use the invitation delivery status to distinguish a requested invitation from confirmed delivery.',
  },
  subscribers: {
    name: 'Manage newsletter subscribers',
    url: admin,
    access: 'Super user or Editor with newsletter access',
    steps: [
      'Open Subscribers from the newsroom header. Use Find by email for the specific authorized record.',
      'To record an authorized opt-out, verify the exact address, choose Unsubscribe for that row, and confirm.',
      'Use Export subscribed CSV only for an authorized export. Treat the file as private newsletter contact data.',
    ],
    check: 'Verify the updated status for an opt-out or confirm the authorized CSV was generated. Report only the necessary subscriber details.',
  },
};

export function formatWorkflow(workflow) {
  return [
    `## ${workflow.name}`,
    `Open ${workflow.url}\n\nAccess required — ${workflow.access}`,
    workflow.steps.map((step, index) => `${index + 1}. ${step}`).join('\n'),
    `**Verify**\n\n${workflow.check}`,
  ].join('\n\n');
}

export function overview() {
  return [
    '# New World Standard newsroom',
    operatingInstructions,
    ...Object.entries(workflows).map(([id, workflow]) => `- \`${id}\` — ${workflow.name}`),
  ].join('\n\n');
}
