const $ = selector => document.querySelector(selector);
const dialog = $('#subscriber-dialog');
const search = $('#subscriber-search');
const rows = $('#subscriber-rows');
const more = $('#subscriber-more');
const showAll = $('#subscriber-show-all');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

export function setupSubscribers(api) {
  let contacts = [];
  let cursor;
  let total;
  let searching = false;
  let loading = false;
  let view = 0;

  function feedback(message, error = false) {
    const note = $('#subscriber-message');
    note.textContent = message;
    note.dataset.error = String(error);
  }

  function render() {
    const sorted = [...contacts].sort((first, second) => second.consentAt.localeCompare(first.consentAt));
    rows.replaceChildren(...sorted.map(contact => {
      const row = document.createElement('tr');
      const address = document.createElement('td');
      const date = document.createElement('td');
      const status = document.createElement('td');
      const actions = document.createElement('td');
      const time = document.createElement('time');
      const badge = document.createElement('span');
      address.textContent = contact.email;
      time.dateTime = contact.consentAt;
      time.textContent = dateFormat.format(new Date(contact.consentAt));
      date.append(time);
      const subscribed = contact.status === 'subscribed';
      badge.className = 'subscriber-status';
      badge.dataset.state = contact.status;
      badge.textContent = subscribed ? 'Subscribed' : 'Unsubscribed';
      status.append(badge);
      if (subscribed) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'quiet';
        button.textContent = 'Unsubscribe';
        button.setAttribute('aria-label', `Unsubscribe ${contact.email}`);
        button.addEventListener('click', () => {
          if (!loading && confirm(`Unsubscribe ${contact.email} from the newsletter?`)) {
            load(async () => {
              const { subscriber } = await api(`/subscribers/${contact.id}/unsubscribe`, 'POST');
              return () => {
                contacts = contacts.map(entry => entry.id === subscriber.id ? subscriber : entry);
                feedback('Subscriber unsubscribed.');
              };
            });
          }
        });
        actions.append(button);
      }
      row.append(address, date, status, actions);
      return row;
    }));
    $('#subscriber-table').hidden = !contacts.length;
    more.hidden = searching || !cursor;
    showAll.hidden = !searching;
  }

  async function load(task) {
    if (loading) return;
    const currentView = view;
    loading = true;
    const buttons = [search.querySelector('[type="submit"]'), more, showAll];
    for (const button of buttons) button.disabled = true;
    feedback('Loading…');
    try {
      const apply = await task();
      if (view !== currentView) return;
      apply();
      render();
    } catch (error) {
      if (view === currentView) feedback(error.message, true);
    } finally {
      if (view === currentView) {
        loading = false;
        for (const button of buttons) button.disabled = false;
      }
    }
  }

  function browse(after) {
    load(async () => {
      const data = await api(`/subscribers${after ? `?cursor=${encodeURIComponent(after)}` : ''}`);
      return () => {
        contacts = after ? [...contacts, ...data.subscribers] : data.subscribers;
        cursor = data.cursor;
        total = data.total;
        searching = false;
        feedback(total ? `${contacts.length} of ${total} contacts` : 'No subscribers yet.');
      };
    });
  }

  $('#open-subscribers').addEventListener('click', () => {
    dialog.showModal();
    browse();
  });
  $('#close-subscribers').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    view++;
    loading = false;
    contacts = [];
    cursor = undefined;
    searching = false;
    for (const button of [search.querySelector('[type="submit"]'), more, showAll]) button.disabled = false;
    search.reset();
    render();
    feedback('');
  });
  more.addEventListener('click', () => browse(cursor));
  showAll.addEventListener('click', () => {
    search.reset();
    browse();
  });
  search.addEventListener('submit', event => {
    event.preventDefault();
    const email = search.elements.email.value;
    load(async () => {
      const data = await api('/subscribers/search', 'POST', { email });
      return () => {
        contacts = data.subscribers;
        searching = true;
        feedback(contacts.length ? '1 matching contact' : 'No contact found for that address.');
      };
    });
  });
}
