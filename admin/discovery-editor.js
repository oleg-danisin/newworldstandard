import discovery from '../editorial/discovery.cjs';

const { DISCOVERY_LIMITS, normalizeDiscovery } = discovery;
const $ = selector => document.querySelector(selector);
const dialog = $('#discovery-dialog');
const form = $('#discovery-form');
const sourceList = $('#discovery-sources');
const addSource = $('#add-discovery-source');
const scalarFields = ['searchTitle', 'searchDescription', 'authorUrl', 'coverAlt'];

function makeSourceField(title, name, type, limit, value) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = type;
  input.name = name;
  input.maxLength = limit;
  input.value = value;
  input.placeholder = type === 'url' ? 'https://…' : 'e.g. Official report';
  input.required = true;
  label.append(title, input);
  return label;
}

export function createDiscoveryEditor({ getArticle, onChange }) {
  let values;
  let editable;

  function updateAddSource() {
    addSource.disabled = sourceList.children.length >= DISCOVERY_LIMITS.sources;
    Array.from(sourceList.children).forEach((row, index) => {
      row.querySelector('button').setAttribute('aria-label', `Remove source ${index + 1}`);
    });
  }

  function appendSource({ title = '', url = '' } = {}) {
    const row = document.createElement('div');
    const remove = document.createElement('button');
    row.className = 'source-row';
    remove.type = 'button';
    remove.className = 'quiet';
    remove.textContent = 'Remove';
    remove.hidden = !editable;
    remove.addEventListener('click', () => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      updateAddSource();
      (next?.querySelector('input') ?? addSource).focus();
    });
    row.append(
      makeSourceField('Source name', 'sourceTitle', 'text', DISCOVERY_LIMITS.sourceTitle, title),
      makeSourceField('Source link', 'sourceUrl', 'url', DISCOVERY_LIMITS.sourceUrl, url),
      remove,
    );
    sourceList.append(row);
    return row;
  }

  function updatePreview() {
    const article = getArticle();
    const title = form.elements.searchTitle.value.trim() || article.title.trim();
    const description = form.elements.searchDescription.value.trim() || article.deck.trim();
    $('#result-title').textContent = title ? `${title} — New World Standard` : 'Your article headline';
    $('#result-description').textContent = description || 'Your article summary';
  }

  function open({ readOnly }) {
    editable = !readOnly;
    for (const name of scalarFields) form.elements[name].value = values?.[name] ?? '';
    form.elements.takeaways.value = values?.takeaways?.join('\n') ?? '';
    sourceList.replaceChildren();
    for (const source of values?.sources ?? []) appendSource(source);
    for (const tip of dialog.querySelectorAll('details[open]')) tip.open = false;
    updateAddSource();
    updatePreview();
    $('#discovery-error').hidden = true;
    $('#discovery-fields').disabled = readOnly;
    $('#apply-discovery').hidden = readOnly;
    addSource.hidden = readOnly;
    $('#close-discovery').textContent = readOnly ? 'Close' : 'Cancel';
    dialog.showModal();
  }

  form.addEventListener('input', () => {
    updatePreview();
    $('#discovery-error').hidden = true;
  });
  addSource.addEventListener('click', () => {
    if (sourceList.children.length >= DISCOVERY_LIMITS.sources) return;
    appendSource().querySelector('input').focus();
    updateAddSource();
  });
  $('#close-discovery').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    for (const tip of dialog.querySelectorAll('details[open]')) {
      if (!tip.contains(event.target)) tip.open = false;
    }
  });
  dialog.addEventListener('keydown', event => {
    const tip = dialog.querySelector('details[open]');
    if (event.key !== 'Escape' || !tip) return;
    event.preventDefault();
    tip.open = false;
    tip.querySelector('summary').focus();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!editable) return;
    try {
      const data = Object.fromEntries(scalarFields.map(name => [name, form.elements[name].value]));
      data.takeaways = form.elements.takeaways.value.split(/\r?\n/).map(point => point.trim()).filter(Boolean);
      data.sources = Array.from(sourceList.children, row => ({
        title: row.querySelector('[name="sourceTitle"]').value,
        url: row.querySelector('[name="sourceUrl"]').value,
      }));
      const updated = normalizeDiscovery(data);
      dialog.close();
      if (JSON.stringify(values ?? {}) !== JSON.stringify(updated)) {
        values = updated;
        onChange();
      }
    } catch (error) {
      $('#discovery-error').textContent = error.message;
      $('#discovery-error').hidden = false;
    }
  });

  return {
    open,
    load: details => { values = details; },
    value: () => values,
  };
}
