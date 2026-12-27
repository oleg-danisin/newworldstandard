const roleLabels = { superuser: 'Super user', 'editorial-editor': 'Editor', 'editorial-writer': 'Writer' };
const roleHelp = {
  superuser: 'Manages staff and can access every newsroom area, including subscribers.',
  'editorial-editor': 'Can review, publish and manage shared tags across the newsroom.',
  'editorial-writer': 'Can write and submit their own stories for review.',
};
const states = { active: 'Active', invited: 'Awaiting activation', suspended: 'Suspended' };
const deliveryHelp = {
  delivered: 'The invitation was delivered.',
  queued: 'The invitation is queued for delivery.',
  accepted: 'The mail provider accepted the invitation.',
  rejected: 'The mail provider rejected the invitation. Check whether the address has been verified before resending.',
  suppressed: 'The mail provider suppressed the invitation.',
  bounced: 'The invitation bounced. Check the recipient’s email address.',
  transport_error: 'The invitation could not reach the mail provider.',
  unconfigured: 'The invitation sender needs to be configured.',
};
const changes = {
  invited: 'invited', invitation_resent: 'resent the invitation to', access_changed: 'changed access for',
  suspended: 'suspended', restored: 'restored access for',
};
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function setupStaffManagement({ api, report, currentUser }) {
  const $ = selector => document.querySelector(selector);
  const dialog = $('#staff-dialog');
  const form = $('#staff-form');
  const fields = form.elements;
  const search = $('#staff-search');
  const list = $('#staff-members');
  const results = $('#staff-results');
  const more = $('#staff-more');
  const activity = $('#staff-activity');
  let selected;
  let cursor;
  let query = '';
  let loading = false;
  let saving = false;
  let revision = 0;

  function message(selector, text, error = false) {
    const note = $(selector);
    note.hidden = !text;
    note.textContent = text;
    note.dataset.error = String(error);
  }

  function row(person) {
    const item = document.createElement('li');
    const details = document.createElement('div');
    const name = document.createElement('strong');
    const address = document.createElement('span');
    const role = document.createElement('span');
    const state = document.createElement('span');
    name.textContent = person.name;
    address.textContent = `@${person.username} · ${person.email}`;
    details.append(name, address);
    role.textContent = roleLabels[person.role];
    role.className = 'staff-role';
    state.className = 'status staff-status';
    state.dataset.state = person.status;
    state.textContent = states[person.status];
    const ownAccount = person.id === currentUser()?.id;
    const action = document.createElement(ownAccount ? 'span' : 'button');
    action.className = ownAccount ? 'staff-action muted' : 'quiet staff-action';
    action.textContent = ownAccount ? 'Your account' : 'Edit access';
    if (!ownAccount) {
      action.type = 'button';
      action.setAttribute('aria-label', `Edit access for ${person.name}`);
      action.addEventListener('click', () => openDialog(person));
    }
    item.className = 'staff-row';
    item.append(details, role, state, action);
    return item;
  }

  async function load(next = query, after, notice) {
    const view = ++revision;
    loading = true;
    results.setAttribute('aria-busy', 'true');
    more.hidden = true;
    search.elements.query.value = next;
    message('#staff-message', 'Loading staff…');
    try {
      const params = new URLSearchParams({ q: next });
      if (after) params.set('cursor', after);
      const page = await api(`/staff?${params}`);
      if (view !== revision) return;
      if (!after) list.replaceChildren();
      list.append(...page.members.map(row));
      query = next;
      cursor = page.cursor;
      $('#staff-columns').hidden = !list.children.length;
      more.hidden = !cursor;
      message('#staff-message', notice || (list.children.length ? '' : 'No staff match this search.'));
    } catch (error) {
      if (view !== revision) return;
      message('#staff-message', error.message, true);
      more.hidden = !cursor;
    } finally {
      if (view === revision) {
        loading = false;
        results.setAttribute('aria-busy', 'false');
      }
    }
  }

  function roleState() {
    const editor = fields.role.value === 'editorial-editor';
    $('#staff-role-description').textContent = roleHelp[fields.role.value];
    $('#staff-subscriber-option').hidden = !editor;
    fields.subscribers.disabled = !editor || saving;
  }

  function openDialog(person) {
    if (loading || saving) return;
    selected = person;
    form.reset();
    const inviting = !person;
    $('#staff-dialog-heading').textContent = inviting ? 'Invite staff' : 'Edit access';
    $('#staff-edit-identity').hidden = inviting;
    $('#staff-edit-identity').textContent = inviting ? '' : `${person.name} · @${person.username}`;
    $('#staff-invite-fields').hidden = !inviting;
    $('#staff-invite-fields').disabled = !inviting;
    $('#staff-access-state').hidden = inviting;
    $('#staff-suspension-help').hidden = inviting;
    $('#staff-invite-help').hidden = !inviting;
    $('#staff-resend').hidden = person?.status !== 'invited';
    $('#staff-save').textContent = inviting ? 'Send invitation' : 'Save access';
    if (person) {
      fields.role.value = person.role;
      fields.subscribers.checked = person.subscribers && person.role === 'editorial-editor';
      fields.state.value = person.status === 'suspended' ? 'suspended' : 'active';
    }
    roleState();
    message('#staff-dialog-message', person?.status === 'invited' ? deliveryHelp[person.delivery] : '');
    dialog.showModal();
    (inviting ? fields.name : fields.role).focus();
  }

  async function mutate(task) {
    if (saving) return;
    saving = true;
    for (const button of form.querySelectorAll('button')) button.disabled = true;
    for (const field of form.querySelectorAll('input, select')) field.disabled = true;
    message('#staff-dialog-message', 'Saving…');
    try {
      const notification = await task();
      dialog.close();
      report(notification);
      await load(selected ? query : '', null, notification);
      if (activity.open) await loadActivity();
    } catch (error) {
      message('#staff-dialog-message', error.message, true);
    } finally {
      saving = false;
      for (const control of form.querySelectorAll('input, select, button')) control.disabled = false;
      roleState();
    }
  }

  async function loadActivity() {
    const view = revision;
    message('#staff-activity-message', 'Loading recent changes…');
    try {
      const { events } = await api('/staff/activity');
      if (view !== revision) return;
      $('#staff-events').replaceChildren(...events.map(event => {
        const item = document.createElement('li');
        const description = document.createElement('span');
        const date = document.createElement('time');
        description.textContent = `${event.actor} ${changes[event.action]} ${event.subject}`;
        date.dateTime = event.createdAt;
        date.textContent = dateFormat.format(new Date(event.createdAt));
        item.append(description, date);
        return item;
      }));
      message('#staff-activity-message', events.length ? '' : 'No staff changes recorded yet.');
    } catch (error) {
      if (view === revision) message('#staff-activity-message', error.message, true);
    }
  }

  $('#staff-invite').addEventListener('click', () => openDialog());
  $('#staff-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  fields.role.addEventListener('change', roleState);
  search.addEventListener('submit', event => {
    event.preventDefault();
    load(search.elements.query.value.trim());
  });
  more.addEventListener('click', () => { if (cursor && !loading) load(query, cursor); });
  activity.addEventListener('toggle', () => { if (activity.open) loadActivity(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const access = { role: fields.role.value, subscribers: fields.subscribers.checked };
    if (selected) {
      const body = { ...access, revision: selected.revision, suspended: fields.state.value === 'suspended' };
      mutate(async () => {
        await api(`/staff/${selected.id}`, 'PATCH', body);
        return 'Staff access saved.';
      });
    } else {
      const body = { ...access, name: fields.name.value, email: fields.email.value, username: fields.username.value };
      mutate(async () => {
        const { mailRequested } = await api('/staff', 'POST', body);
        return mailRequested ? 'Account created. Invitation requested.' : 'Account created. You can retry the invitation from Edit access.';
      });
    }
  });
  $('#staff-resend').addEventListener('click', () => mutate(async () => {
    const { mailRequested } = await api(`/staff/${selected.id}/resend`, 'POST');
    return mailRequested ? 'Invitation requested again.' : 'The invitation could not be requested. Try again.';
  }));
  return {
    load,
    clear() {
      revision++;
      loading = false;
      if (dialog.open) dialog.close();
      form.reset();
      activity.open = false;
      selected = undefined;
      cursor = undefined;
      query = '';
      list.replaceChildren();
      $('#staff-events').replaceChildren();
      $('#staff-columns').hidden = true;
      more.hidden = true;
      message('#staff-message', '');
    },
  };
}
