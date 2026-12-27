const emptyStates = {
  review: 'Stories appear here when writers submit them for review.',
  ready: 'Approved stories appear here when they’re ready to publish.',
  drafts: 'New and returned stories appear here while writers work on them.',
  published: 'Published stories will appear here.',
};
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export function setupReviewDashboard({ api, run, openStory, labels, canPublish }) {
  const dashboard = document.querySelector('#editor-dashboard');
  const results = dashboard.querySelector('#review-results');
  const filterGroup = dashboard.querySelector('#review-filters');
  const columns = dashboard.querySelector('#review-columns');
  const list = dashboard.querySelector('#review-stories');
  const status = dashboard.querySelector('#review-status');
  const more = dashboard.querySelector('#review-more');
  let phase = 'review';
  let cursor = null;
  let retry = false;

  function row(story) {
    const item = document.createElement('li');
    const details = document.createElement('div');
    const title = document.createElement('button');
    const byline = document.createElement('p');
    const state = document.createElement('span');
    const updated = document.createElement('time');
    const action = document.createElement('button');
    item.className = 'review-row';
    title.type = action.type = 'button';
    title.className = 'quiet review-title';
    title.textContent = story.title;
    title.addEventListener('click', () => openStory(story.id));
    details.append(title);
    if (story.deck) {
      const deck = document.createElement('p');
      deck.className = 'review-deck';
      deck.textContent = story.deck;
      details.append(deck);
    }
    byline.className = 'review-byline';
    byline.textContent = story.author || 'Byline pending';
    details.append(byline);
    state.className = 'status';
    state.dataset.status = story.status;
    state.textContent = labels[story.status];
    updated.dateTime = story.updatedAt;
    updated.textContent = dateFormat.format(new Date(story.updatedAt));
    const publish = ['approved', 'publishing'].includes(story.status) && canPublish();
    action.className = publish || story.status === 'in_review' ? 'secondary review-action' : 'quiet review-action';
    action.textContent = publish ? (story.status === 'publishing' ? 'Retry publication…' : 'Publish…')
      : story.status === 'in_review' ? 'Review story' : story.status === 'draft' ? 'Open draft' : 'Open story';
    action.setAttribute('aria-label', `${action.textContent.replace('…', '')} — ${story.title}`);
    action.addEventListener('click', () => openStory(story.id, { publish }));
    item.append(details, state, updated, action);
    return item;
  }

  async function load(next = phase, after = null) {
    phase = next;
    if (!after) {
      cursor = null;
      list.replaceChildren();
      columns.hidden = true;
    }
    for (const button of filterGroup.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.phase === phase));
    dashboard.querySelector('#review-connection').hidden = phase !== 'ready' || canPublish();
    more.hidden = true;
    retry = false;
    status.hidden = false;
    status.dataset.error = 'false';
    status.textContent = 'Loading stories…';
    results.setAttribute('aria-busy', 'true');
    try {
      const query = new URLSearchParams({ phase });
      if (after) query.set('cursor', after);
      const page = await api(`/review-queue?${query}`);
      cursor = page.cursor;
      list.append(...page.stories.map(row));
      columns.hidden = !list.children.length;
      status.hidden = Boolean(list.children.length);
      status.textContent = emptyStates[phase];
      for (const button of filterGroup.querySelectorAll('button')) {
        const count = button.querySelector('[data-count]');
        count.textContent = page.counts[button.dataset.phase];
        count.hidden = false;
      }
      more.textContent = 'Load more stories';
      more.hidden = !cursor;
    } catch (error) {
      status.textContent = error.message;
      status.dataset.error = 'true';
      retry = true;
      more.textContent = 'Try again';
      more.hidden = false;
    } finally {
      results.setAttribute('aria-busy', 'false');
    }
  }

  filterGroup.addEventListener('click', async event => {
    const filter = event.target.closest('button[data-phase]');
    if (!filter || filter.dataset.phase === phase && !retry) return;
    await run(() => load(filter.dataset.phase));
    if (!dashboard.hidden && document.activeElement === document.body) filter.focus({ preventScroll: true });
  });
  more.addEventListener('click', () => run(() => load(phase, cursor)));
  return { load };
}
