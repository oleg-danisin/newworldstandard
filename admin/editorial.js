import { createComposer } from './composer.js';
import { createDiscoveryEditor } from './discovery-editor.js';
import { createTagEditor } from './tag-editor.js';
import { setupSubscribers } from './subscribers.js';
import { setupReviewDashboard } from './review-dashboard.js';
import { setupStaffManagement } from './staff-management.js';

const $ = selector => document.querySelector(selector);
const form = $('#story-form');
const fields = $('#story-fields');
const storyList = $('#stories');
const headline = form.elements.title;
const deck = form.elements.deck;
const stages = ['draft', 'in_review', 'approved', 'published'];
const labels = {
  draft: 'Draft', in_review: 'In review', approved: 'Approved',
  publishing: 'Publishing', published: 'Published',
};
const fragment = new URLSearchParams(location.hash.slice(1));
const passwordLink = fragment.get('invite_token')
  ? { action: 'invite', token: fragment.get('invite_token') }
  : fragment.get('recovery_token') && { action: 'reset', token: fragment.get('recovery_token') };
if (passwordLink) history.replaceState(null, '', location.pathname + location.search);

let user;
let story;
let cursor;
let listed = new Map();
let busy = false;
let dirty = false;
let revision = 0;
let nextSave;
let saving;
let noticeTimer;
let sidebarLoaded = false;

const composer = createComposer({
  onChange: markDirty, onCoverChange: setCover, prepareDraft: prepareMediaDraft,
  hasHeadline: () => Boolean(headline.value.trim()),
  onHeadline: value => { headline.value = value; markDirty(); },
});
const discoveryEditor = createDiscoveryEditor({
  getArticle: () => ({ title: headline.value, deck: deck.value }),
  onChange: markDirty,
});
const tagEditor = createTagEditor({ api, onChange: markDirty });
setupSubscribers(api);
const staff = setupStaffManagement({ api, report, currentUser: () => user });
const dashboard = setupReviewDashboard({
  api, run, labels,
  canPublish: () => user?.publishEnabled !== false,
  openStory: (id, { publish = false } = {}) => navigate(async () => {
    if (!sidebarLoaded) await loadStories();
    await openStory(id);
    await enterWorkspace();
    $('#story-heading').focus();
    if (publish && ['approved', 'publishing'].includes(story.status)) confirmPublication();
  }),
});

async function api(path, method = 'GET', body) {
  const response = await fetch(`/api/editorial${path}`, {
    method,
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = new Error(result?.error?.message || 'The editorial service is unavailable.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function report(message, error = false) {
  clearTimeout(noticeTimer);
  const notice = $('#message');
  notice.textContent = message;
  notice.hidden = !message;
  notice.classList.toggle('error', error);
  if (message && !error) noticeTimer = setTimeout(() => { notice.hidden = true; }, 3500);
}

function controls() {
  const state = story?.status ?? 'draft';
  const editing = state === 'draft';
  fields.disabled = busy || !editing;
  headline.readOnly = deck.readOnly = busy || !editing;
  composer.setEditable(!busy && editing);
  $('#format-toolbar').hidden = !editing;
  for (const button of document.querySelectorAll('.top-actions button, .workflow-actions button, .editor-actions button, .queue button, .editor-dashboard button, #open-dashboard, #sign-out, #open-discovery, #manage-tags')) {
    button.disabled = busy;
  }
  $('#choose-tags').hidden = !editing;
  const publishingAvailable = user?.publishEnabled !== false;
  $('#manage-tags').hidden = !user?.editor || !publishingAvailable;
  $('#dashboard-tags').hidden = !user?.editor || !publishingAvailable;
  $('#open-staff').hidden = !user?.superuser;
  $('#open-dashboard').hidden = !user?.editor;
  $('#open-subscribers').hidden = !user?.manageSubscribers;
  $('#save').hidden = !editing;
  $('#preview').hidden = !story;
  $('#reload').hidden = !story;
  $('[data-action="submit"]').hidden = !story || !editing;
  $('[data-action="approve"]').hidden = !user?.editor || state !== 'in_review';
  const canPublishStory = user?.editor && ['approved', 'publishing'].includes(state);
  const publishButton = $('[data-action="publish"]');
  publishButton.hidden = !canPublishStory || !publishingAvailable;
  publishButton.textContent = state === 'publishing' ? 'Retry publication' : 'Publish';
  $('#publish-offline').hidden = !canPublishStory || publishingAvailable;
  $('#show-return').hidden = !user?.editor || !['in_review', 'approved'].includes(state);
  $('#editor-actions').hidden = !user?.editor || !['in_review', 'approved', 'publishing'].includes(state);
}

async function run(task) {
  if (busy) return;
  busy = true;
  controls();
  report('');
  try {
    await task();
  } catch (error) {
    report(error.status === 401 && user ? 'Your session expired. Keep this tab open and sign in again before saving.' : error.message, true);
  } finally {
    busy = false;
    controls();
  }
}

function setQueue(open) {
  $('#story-queue').classList.toggle('queue-open', open);
  const toggle = $('#toggle-queue');
  toggle.setAttribute('aria-expanded', open);
  toggle.setAttribute('aria-label', open ? 'Hide stories' : 'Show stories');
}

function showSignIn() {
  user = null;
  $('#desk').hidden = true;
  $('#editor-dashboard').hidden = true;
  $('#staff-manager').hidden = true;
  staff.clear();
  $('#loading').hidden = true;
  $('#sign-out').hidden = true;
  $('#toggle-queue').hidden = true;
  $('#sign-in').hidden = false;
  listed.clear();
  sidebarLoaded = false;
  show(null, { keepQuery: true });
}

async function enterDashboard({ focus = false } = {}) {
  $('#desk').hidden = true;
  $('#toggle-queue').hidden = true;
  $('#staff-manager').hidden = true;
  staff.clear();
  const url = new URL(location.href);
  url.searchParams.delete('view');
  history.replaceState(null, '', url);
  $('#editor-dashboard').hidden = false;
  if (focus) $('#dashboard-heading').focus();
  await dashboard.load();
}

async function enterWorkspace() {
  $('#editor-dashboard').hidden = true;
  $('#staff-manager').hidden = true;
  $('#desk').hidden = false;
  $('#toggle-queue').hidden = false;
  if (!sidebarLoaded) await loadStories();
}

async function enterStaff({ focus = false } = {}) {
  if (!user?.superuser) return;
  $('#editor-dashboard').hidden = true;
  $('#desk').hidden = true;
  $('#toggle-queue').hidden = true;
  const url = new URL(location.href);
  url.searchParams.delete('story');
  url.searchParams.set('view', 'staff');
  history.replaceState(null, '', url);
  $('#staff-manager').hidden = false;
  if (focus) $('#staff-heading').focus();
  await staff.load();
}

function setCover(path, change = true) {
  form.elements.cover.value = path ?? '';
  const thumbnail = $('#cover-thumb');
  thumbnail.hidden = !path;
  $('#cover-icon').hidden = Boolean(path);
  $('#clear-cover').hidden = !path;
  $('#cover-picker-label').textContent = path ? 'Change cover' : 'Choose an image';
  thumbnail.replaceChildren();
  if (path) {
    const image = document.createElement('img');
    image.src = path;
    image.alt = '';
    thumbnail.append(image);
  }
  if (change) markDirty();
}

function show(entry, { keepQuery = false } = {}) {
  story = entry;
  dirty = false;
  clearTimeout(nextSave);
  for (const name of ['title', 'deck', 'author']) form.elements[name].value = entry?.[name] ?? '';
  form.elements.category.value = entry?.category ?? 'Ideas';
  composer.setContent(entry?.editorHtml);
  discoveryEditor.load(entry?.discovery);
  tagEditor.loadStory(entry);
  setCover(entry?.cover, false);
  if (!keepQuery) {
    const locationUrl = new URL(location.href);
    if (entry) locationUrl.searchParams.set('story', entry.id);
    else locationUrl.searchParams.delete('story');
    history.replaceState(null, '', locationUrl);
  }
  setQueue(false);
  $('#return-form').reset();
  if ($('#return-dialog').open) $('#return-dialog').close();
  if ($('#publish-dialog').open) $('#publish-dialog').close();
  showStoryState();
  controls();
}

function showStoryState() {
  const state = story?.status ?? 'draft';
  $('#story-heading').textContent = story?.title ?? 'New story';
  $('#story-status').textContent = labels[state];
  $('#story-status').dataset.status = state;
  $('#story-status').hidden = !story;
  const index = stages.indexOf(state === 'publishing' ? 'approved' : state);
  for (const [position, stage] of Array.from($('#workflow-steps').children).entries()) {
    if (position === index) stage.setAttribute('aria-current', 'step');
    else stage.removeAttribute('aria-current');
    stage.classList.toggle('complete', position < index);
  }
  $('#review-note p').textContent = story?.reviewNote ?? '';
  $('#review-note').hidden = !story?.reviewNote;
  $('#published').hidden = !story?.publicUrl;
  if (story?.publicUrl) $('#public-link').href = story.publicUrl;
  if (story) $('#preview').href = `/api/editorial/stories/${story.id}/preview`;
  $('#save-status').textContent = dirty ? 'Unsaved changes' : story?.status === 'draft' ? 'All changes saved' : '';
  renderList();
}

function renderList() {
  const query = $('#story-search').value.trim().toLocaleLowerCase();
  const entries = [...listed.values()]
    .filter(entry => `${entry.title} ${entry.author} ${labels[entry.status]}`.toLocaleLowerCase().includes(query))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const empty = $('#empty-stories');
  empty.hidden = Boolean(entries.length);
  empty.textContent = query ? 'No stories match your search.' : 'No stories yet.';
  const glyph = $('.document-state > svg');
  storyList.replaceChildren(...entries.map(entry => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    const status = document.createElement('small');
    const label = document.createElement('span');
    const icon = document.createElement('span');
    icon.className = 'story-glyph';
    if (glyph) icon.append(glyph.cloneNode(true));
    button.type = 'button';
    button.className = 'story-choice';
    button.disabled = busy;
    if (entry.id === story?.id) button.setAttribute('aria-current', 'true');
    label.textContent = entry.title;
    status.textContent = labels[entry.status];
    label.append(status);
    button.append(icon, label);
    button.addEventListener('click', () => navigate(async () => {
      await openStory(entry.id);
      $('#story-heading').focus({ preventScroll: true });
    }));
    item.append(button);
    return item;
  }));
}

async function loadStories(after) {
  const data = await api(`/stories${after ? `?cursor=${encodeURIComponent(after)}` : ''}`);
  if (!after) listed = new Map();
  for (const entry of data.stories) listed.set(entry.id, entry);
  cursor = data.cursor;
  sidebarLoaded = true;
  $('#more').hidden = !cursor;
  renderList();
}

async function openStory(id) {
  const { story: entry } = await api(`/stories/${id}`);
  listed.set(entry.id, entry);
  show(entry);
}

async function signIn() {
  const session = await api('/session');
  user = session.user;
  form.elements.category.replaceChildren(...session.categories.map(value => new Option(value, value)));
  for (const id of ['sign-in', 'choose-password', 'loading']) $(`#${id}`).hidden = true;
  $('#sign-out').hidden = false;
  show(null, { keepQuery: true });
  void tagEditor.refresh().catch(() => {});
  const params = new URL(location.href).searchParams;
  const id = params.get('story');
  if (user.superuser && params.get('view') === 'staff') {
    await enterStaff();
    return;
  }
  if (user.editor && !id) {
    await enterDashboard();
    return;
  }
  await enterWorkspace();
  if (id) await openStory(id);
}

function markDirty() {
  if (!user) return;
  dirty = true;
  revision += 1;
  $('#save-status').textContent = 'Unsaved changes';
  clearTimeout(nextSave);
  if (headline.value.trim()) nextSave = setTimeout(autosave, 1200);
}

async function prepareMediaDraft(suggested = 'Untitled story') {
  if (!headline.value.trim()) {
    headline.value = suggested.slice(0, 180);
    markDirty();
  }
  await saveDraft();
  return story.id;
}

async function autosave() {
  if (busy || !dirty || story && story.status !== 'draft') return;
  try {
    await saveDraft();
  } catch (error) {
    $('#save-status').textContent = 'Changes need saving';
    report(error.status === 401 ? 'Your session expired. Keep this tab open and sign in again before saving.' : error.message, true);
  }
}

async function navigate(task) {
  if (dirty && !headline.value.trim() && !confirm('Leave this untitled draft without saving?')) return;
  await run(async () => {
    if (dirty && headline.value.trim()) await saveDraft();
    await task();
  });
}

async function saveDraft() {
  clearTimeout(nextSave);
  if (saving) await saving;
  clearTimeout(nextSave);
  if (!dirty && story) return;
  const currentRevision = revision;
  const values = Object.fromEntries(['title', 'deck', 'author', 'category', 'cover']
    .map(name => [name, form.elements[name].value]));
  Object.assign(values, tagEditor.fields());
  values.body = composer.getHTML();
  values.bodyFormat = 'html';
  const discovery = discoveryEditor.value();
  if (discovery) values.discovery = discovery;
  $('#save-status').textContent = 'Saving…';
  saving = (async () => {
    const { story: saved } = story
      ? await api(`/stories/${story.id}`, 'PATCH', { ...values, version: story.version })
      : await api('/stories', 'POST', values);
    story = saved;
    dirty = revision !== currentRevision;
    const url = new URL(location.href);
    url.searchParams.set('story', saved.id);
    history.replaceState(null, '', url);
    listed.set(saved.id, saved);
    showStoryState();
    controls();
  })();
  try {
    await saving;
  } catch (error) {
    $('#save-status').textContent = 'Changes need saving';
    throw error;
  } finally {
    saving = undefined;
    if (revision !== currentRevision && !busy && dirty) nextSave = setTimeout(autosave, 1200);
  }
}

async function transition(action, note) {
  const { story: result } = await api(`/stories/${story.id}/${action}`, 'POST', { version: story.version, note });
  listed.set(result.id, result);
  show(result);
  const messages = { submit: 'Sent for review.', approve: 'Story approved.', return: 'Story returned to draft.', publish: 'Story sent to the site build.' };
  report(messages[action]);
}

$('#sign-in').addEventListener('submit', event => {
  event.preventDefault();
  const credentials = Object.fromEntries(new FormData(event.currentTarget));
  run(async () => {
    await api('/session', 'POST', credentials);
    event.target.reset();
    await signIn();
  });
});
$('#recover').addEventListener('click', () => {
  const login = $('#sign-in').elements.login;
  if (!login.reportValidity()) return;
  run(async () => {
    await api('/session/recovery', 'POST', { login: login.value });
    report('If this matches an account, a password reset link will arrive by email.');
  });
});
$('#choose-password').addEventListener('submit', event => {
  event.preventDefault();
  const password = event.currentTarget.elements.password.value;
  run(async () => {
    await api(`/session/${passwordLink.action}`, 'POST', { token: passwordLink.token, password });
    event.target.reset();
    try {
      await signIn();
    } catch (error) {
      if (error.status !== 401) throw error;
      $('#choose-password').hidden = true;
      showSignIn();
      report('Password saved. Sign in to open the newsroom.');
    }
  });
});
$('#sign-out').addEventListener('click', () => navigate(async () => {
  await api('/session', 'DELETE');
  showSignIn();
}));

$('#toggle-queue').addEventListener('click', () => setQueue(!$('#story-queue').classList.contains('queue-open')));
$('#open-discovery').addEventListener('click', () => {
  discoveryEditor.open({ readOnly: Boolean(story && story.status !== 'draft') });
});
$('#story-search').addEventListener('input', renderList);
$('#open-dashboard').addEventListener('click', () => navigate(async () => {
  show(null);
  await enterDashboard({ focus: true });
}));
$('#open-staff').addEventListener('click', () => navigate(() => enterStaff({ focus: true })));
$('#staff-back').addEventListener('click', () => navigate(() => enterDashboard({ focus: true })));
async function newStory() {
  show(null);
  await enterWorkspace();
  headline.focus();
}
for (const selector of ['#new-story', '#dashboard-new']) {
  $(selector).addEventListener('click', () => navigate(newStory));
}
$('#more').addEventListener('click', () => run(() => loadStories(cursor)));
$('#reload').addEventListener('click', () => {
  if (!dirty || confirm('Reload the saved story and discard changes in this tab?')) run(async () => {
    if (saving) await saving.catch(() => {});
    await openStory(story.id);
  });
});
$('#preview').addEventListener('click', event => {
  if (!dirty) return;
  event.preventDefault();
  if (busy || !form.reportValidity()) return;
  const preview = window.open('about:blank', '_blank');
  if (preview) preview.opener = null;
  run(async () => {
    try {
      await saveDraft();
      if (preview) preview.location = $('#preview').href;
      else report('Draft saved. Open Preview again to view it.');
    } catch (error) {
      preview?.close();
      throw error;
    }
  });
});
form.addEventListener('input', event => {
  if (!event.target.closest('#editor-content')) markDirty();
});
form.addEventListener('submit', event => {
  event.preventDefault();
  run(async () => {
    await saveDraft();
    report('Draft saved.');
  });
});
document.addEventListener('keydown', event => {
  if (user && !$('#desk').hidden && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && (!story || story.status === 'draft')) {
    event.preventDefault();
    if (!document.querySelector('dialog[open]')) form.requestSubmit($('#save'));
  }
});
function confirmPublication() {
  $('#publication-summary').textContent = `“${story.title}” will be sent to the public site build.`;
  $('#publish-dialog').showModal();
}
function storyAction(event) {
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (!action) return;
  if (action === 'submit' && !form.reportValidity()) return;
  if (action === 'publish') {
    confirmPublication();
    return;
  }
  run(async () => {
    if (action === 'submit') await saveDraft();
    await transition(action);
  });
}
$('#story-actions').addEventListener('click', storyAction);
$('#editor-actions').addEventListener('click', storyAction);
$('#show-return').addEventListener('click', () => {
  $('#return-dialog').showModal();
  $('#return-form').elements.note.focus();
});
$('#cancel-return').addEventListener('click', () => $('#return-dialog').close());
$('#return-form').addEventListener('submit', event => {
  event.preventDefault();
  const note = event.currentTarget.elements.note.value;
  run(() => transition('return', note));
});
$('#cancel-publish').addEventListener('click', () => $('#publish-dialog').close());
$('#publish-form').addEventListener('submit', event => {
  event.preventDefault();
  $('#publish-dialog').close();
  run(() => transition('publish'));
});
window.addEventListener('beforeunload', event => {
  if (dirty || saving) event.preventDefault();
});

if (passwordLink) {
  $('#loading').hidden = true;
  $('#choose-password').hidden = false;
} else {
  run(async () => {
    try {
      await signIn();
    } catch (error) {
      if (!user) showSignIn();
      if (error.status !== 401) throw error;
    }
  });
}
