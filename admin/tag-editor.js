import taxonomy from '../editorial/tags.cjs';

const { TAGS_PER_STORY, seedTags, tagKey, findTag } = taxonomy;
const $ = selector => document.querySelector(selector);
const picker = $('#tag-picker');
const pickerOptions = $('#tag-picker-options');
const manager = $('#tag-manager');
const catalogList = $('#tag-catalog-list');
const editor = $('#tag-editor-form');

function feedback(id, message, error = false) {
  const note = $(`#${id}`);
  note.textContent = message;
  note.hidden = !message;
  note.dataset.error = String(error);
}

export function createTagEditor({ api, onChange }) {
  let catalog = seedTags;
  let version = null;
  let loading;
  let writing = false;
  let selected = { tagIds: [], tags: [] };
  let pending;
  let editing;
  let editingVersion;

  function renderChips() {
    const list = $('#story-tags');
    const names = new Map(selected.tagIds.map(id => [id, catalog.find(tag => tag.id === id)?.name ?? id.replaceAll('-', ' ')]));
    for (const name of selected.tags) {
      const tag = findTag(catalog, name);
      names.set(tag?.id ?? tagKey(name), tag?.name ?? name);
    }
    list.replaceChildren(...[...names.values()].map(name => {
      const chip = document.createElement('li');
      chip.textContent = name;
      return chip;
    }));
    list.hidden = !names.size;
  }

  function loadCatalog() {
    loading ??= api('/tags').then(result => {
      catalog = result.tags;
      version = result.version;
      renderChips();
    }).finally(() => { loading = undefined; });
    return loading;
  }

  function sortTags(tags) {
    return [...tags].sort((first, second) => first.name.localeCompare(second.name));
  }

  function matchesQuery(tag, query) {
    return [tag.name, ...tag.aliases].some(name => tagKey(name).includes(query));
  }

  function updatePickerCount() {
    const count = pending.tagIds.size + pending.tags.size;
    $('#tag-picker-count').textContent = `${count} of ${TAGS_PER_STORY} selected`;
    for (const input of pickerOptions.querySelectorAll('input[type="checkbox"]')) {
      input.disabled = !input.checked && count >= TAGS_PER_STORY;
    }
  }

  function renderPicker() {
    const query = tagKey($('#tag-picker-search').value);
    const visible = sortTags(catalog).filter(tag => (!tag.archived || selected.tagIds.includes(tag.id)) && matchesQuery(tag, query));
    const choices = [
      ...visible.map(tag => ({ label: tag.name, id: tag.id, kind: 'tagIds', note: tag.archived ? ' · Archived' : '' })),
      ...[...pending.legacyChoices].filter(label => tagKey(label).includes(query))
        .map(label => ({ label, id: label, kind: 'tags', note: ' · Existing label' })),
    ];
    pickerOptions.replaceChildren(...choices.map(choice => {
      const row = document.createElement('label');
      const box = document.createElement('input');
      const text = document.createElement('span');
      row.className = 'tag-checkbox';
      box.type = 'checkbox';
      box.checked = pending[choice.kind].has(choice.id);
      text.textContent = choice.label + choice.note;
      box.addEventListener('change', () => {
        if (box.checked) pending[choice.kind].add(choice.id);
        else pending[choice.kind].delete(choice.id);
        updatePickerCount();
      });
      row.append(box, text);
      return row;
    }));
    updatePickerCount();
    feedback('tag-picker-status', choices.length ? '' : 'No matching tags.');
  }

  function resolveLegacySelection() {
    for (const label of pending.tags) {
      const match = findTag(catalog, label);
      if (match && (!match.archived || pending.tagIds.has(match.id))) {
        pending.tagIds.add(match.id);
        pending.tags.delete(label);
        pending.legacyChoices.delete(label);
      }
    }
  }

  async function openPicker() {
    $('#tag-picker-search').value = '';
    pending = { tagIds: new Set(selected.tagIds), tags: new Set(selected.tags), legacyChoices: new Set(selected.tags) };
    picker.showModal();
    resolveLegacySelection();
    renderPicker();
    try {
      await loadCatalog();
      if (picker.open) {
        resolveLegacySelection();
        renderPicker();
      }
    } catch (error) {
      feedback('tag-picker-status', error.message, true);
    }
  }

  function renderManager() {
    const query = tagKey($('#tag-manager-search').value);
    const tags = sortTags(catalog).filter(tag => matchesQuery(tag, query));
    catalogList.replaceChildren(...tags.map(tag => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiet';
      button.textContent = tag.name;
      if (tag.id === editing?.id) button.setAttribute('aria-current', 'true');
      if (tag.archived) {
        const status = document.createElement('small');
        status.textContent = 'Archived';
        button.append(status);
      }
      button.addEventListener('click', () => openTagEditor(tag));
      row.append(button);
      return row;
    }));
    return tags.length;
  }

  function openTagEditor(tag) {
    if (writing) return;
    editing = tag;
    editingVersion = version;
    editor.hidden = false;
    $('#tag-editor-heading').textContent = tag ? 'Edit tag' : 'New tag';
    editor.elements.tagName.value = tag?.name ?? '';
    editor.elements.tagDescription.value = tag?.description ?? '';
    editor.elements.tagArchived.checked = tag?.archived ?? false;
    for (const id of ['tag-address', 'tag-archive-field', 'tag-archive-help']) $(`#${id}`).hidden = !tag;
    $('#tag-address').textContent = tag ? `/tags/${tag.id}/` : '';
    renderManager();
    catalogList.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
    feedback('tag-manager-status', '');
    editor.elements.tagName.focus();
  }

  async function refreshManager() {
    $('#new-tag').disabled = true;
    feedback('tag-manager-status', 'Loading tags…');
    try {
      await loadCatalog();
      feedback('tag-manager-status', renderManager() ? '' : 'No matching tags.');
    } catch (error) {
      feedback('tag-manager-status', error.message, true);
    } finally {
      $('#new-tag').disabled = false;
    }
  }

  $('#choose-tags').addEventListener('click', openPicker);
  $('#tag-picker-search').addEventListener('input', renderPicker);
  $('#cancel-tag-picker').addEventListener('click', () => picker.close());
  $('#tag-picker-form').addEventListener('submit', event => {
    event.preventDefault();
    const next = { tagIds: [...pending.tagIds], tags: [...pending.tags] };
    picker.close();
    if (JSON.stringify(next) !== JSON.stringify(selected)) {
      selected = next;
      renderChips();
      onChange();
    }
  });

  function openManager() {
    editing = undefined;
    editor.hidden = true;
    $('#tag-manager-search').value = '';
    renderManager();
    manager.showModal();
    refreshManager();
  }
  $('#manage-tags').addEventListener('click', openManager);
  $('#dashboard-tags').addEventListener('click', openManager);
  $('#tag-manager-search').addEventListener('input', () => {
    feedback('tag-manager-status', renderManager() ? '' : 'No matching tags.');
  });
  $('#close-tag-manager').addEventListener('click', () => manager.close());
  $('#reload-tag-catalog').addEventListener('click', () => { if (!writing) refreshManager(); });
  $('#new-tag').addEventListener('click', () => openTagEditor());
  $('#cancel-tag-editor').addEventListener('click', () => {
    if (writing) return;
    editing = undefined;
    editor.hidden = true;
    renderManager();
    $('#new-tag').focus();
  });
  editor.addEventListener('submit', async event => {
    event.preventDefault();
    if (writing) return;
    writing = true;
    const saveButton = editor.querySelector('[type="submit"]');
    saveButton.disabled = true;
    feedback('tag-manager-status', 'Saving tag…');
    try {
      const result = await api(editing ? `/tags/${editing.id}` : '/tags', editing ? 'PATCH' : 'POST', {
        version: editingVersion,
        name: editor.elements.tagName.value,
        description: editor.elements.tagDescription.value,
        archived: editor.elements.tagArchived.checked,
      });
      catalog = result.tags;
      version = result.version;
      writing = false;
      if (manager.open) openTagEditor(result.tag);
      renderChips();
      feedback('tag-manager-status', 'Tag saved. Topic pages update with the next site build.');
    } catch (error) {
      feedback('tag-manager-status', error.message, true);
    } finally {
      writing = false;
      saveButton.disabled = false;
    }
  });

  return {
    refresh: loadCatalog,
    loadStory(story) {
      selected = { tagIds: story?.tagIds ?? [], tags: story?.tags ?? [] };
      renderChips();
    },
    fields: () => selected,
  };
}
