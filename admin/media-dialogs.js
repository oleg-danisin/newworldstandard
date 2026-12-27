import { checkFile, uploadFile, uploadType } from './uploads.js';
import { importWord } from './word-import.js';

const $ = selector => document.querySelector(selector);
const mediaDialog = $('#image-dialog');
const mediaForm = $('#image-form');
const mediaSubmit = $('#apply-image');
const wordDialog = $('#word-dialog');
const wordForm = $('#word-form');

function showStatus(element, message, error = false) {
  element.textContent = message;
  element.hidden = !message;
  element.dataset.error = String(error);
}

function transfer(dialog, form, status) {
  let active;
  const cancel = () => active?.abort();
  dialog.addEventListener('close', cancel);
  dialog.addEventListener('cancel', cancel);
  dialog.querySelector('[data-close]').addEventListener('click', () => { cancel(); dialog.close(); });
  return async task => {
    if (active) return;
    active = new AbortController();
    const { signal } = active;
    const controls = [...form.elements].filter(input => !input.matches('[data-close]') && !input.disabled);
    for (const input of controls) input.disabled = true;
    form.setAttribute('aria-busy', 'true');
    try {
      await task(signal);
    } catch (error) {
      if (!signal.aborted) showStatus(status, error.message, true);
    } finally {
      active = undefined;
      form.removeAttribute('aria-busy');
      for (const input of controls) input.disabled = false;
    }
  };
}

export function createMediaDialogs({ prepareDraft, hasBody, hasHeadline, onInsert, onImport }) {
  let target;
  let selected;
  let media;
  const upload = transfer(mediaDialog, mediaForm, $('#media-status'));
  const convert = transfer(wordDialog, wordForm, $('#word-status'));

  function enableMedia() {
    mediaSubmit.disabled = !selected && !mediaForm.elements.file.files.length;
  }

  async function openMedia(nextTarget) {
    target = nextTarget;
    selected = '';
    mediaForm.reset();
    const video = target === 'video';
    const alt = $('#image-alt');
    $('#image-heading').textContent = video ? 'Insert a video' : target === 'cover' ? 'Choose a cover image' : 'Insert an image';
    alt.hidden = target === 'cover';
    alt.querySelector('span').textContent = video ? 'Video description' : 'Image description';
    mediaForm.elements.alt.required = target !== 'cover';
    mediaForm.elements.alt.placeholder = video ? 'Describe the video for readers' : 'Describe the image for readers';
    mediaForm.elements.file.accept = video ? 'video/mp4,video/webm,.mp4,.webm' : 'image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif';
    $('#media-formats').textContent = video ? 'MP4 or WebM, up to 16 MB.' : 'JPEG, PNG, WebP, or GIF, up to 4 MB.';
    mediaSubmit.textContent = video ? 'Insert video' : 'Use image';
    $('#site-image-library').hidden = video;
    showStatus($('#media-status'), '');
    enableMedia();
    mediaDialog.showModal();
    if (video) return;

    const state = $('#image-library-state');
    const library = $('#image-library');
    library.replaceChildren();
    state.textContent = 'Loading images…';
    try {
      media ??= await fetch('/admin/media.json').then(response => {
        if (!response.ok) throw new Error('The image library is unavailable. You can still upload a file.');
        return response.json();
      });
      if (!mediaDialog.open || target !== nextTarget) return;
      state.textContent = media.length ? 'Site image library' : 'The site image library is empty.';
      for (const source of media) {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'image-option';
        option.setAttribute('aria-pressed', 'false');
        const image = document.createElement('img');
        image.src = source.path;
        image.alt = '';
        image.loading = 'lazy';
        option.append(image, source.name);
        option.addEventListener('click', () => {
          if (mediaForm.getAttribute('aria-busy') === 'true') return;
          library.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
          option.setAttribute('aria-pressed', 'true');
          selected = source.path;
          mediaForm.elements.file.value = '';
          showStatus($('#media-status'), '');
          enableMedia();
        });
        library.append(option);
      }
    } catch (error) {
      state.textContent = error.message;
    }
  }

  mediaForm.elements.file.addEventListener('change', () => {
    selected = '';
    $('#image-library [aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    showStatus($('#media-status'), '');
    enableMedia();
  });
  mediaForm.addEventListener('submit', event => {
    event.preventDefault();
    const file = mediaForm.elements.file.files[0];
    const description = mediaForm.elements.alt.value.trim();
    const destination = target;
    const kind = destination === 'video' ? 'video' : 'image';
    const librarySource = selected;
    if (destination !== 'cover' && !description) {
      showStatus($('#media-status'), `Add a short ${kind} description.`, true);
      return;
    }
    upload(async signal => {
      let path = librarySource;
      if (file) {
        const type = uploadType(file);
        checkFile(file, type, kind);
        const story = await prepareDraft();
        showStatus($('#media-status'), `Uploading ${kind}…`);
        path = await uploadFile({ story, file, type, signal, progress: (sent, total) => {
          showStatus($('#media-status'), sent < total ? `Uploading ${kind} · ${Math.round(sent / total * 100)}%` : 'Finishing upload…');
        } });
      }
      signal.throwIfAborted();
      if (path) {
        mediaDialog.close();
        onInsert(destination, path, description);
      }
    });
  });

  wordForm.addEventListener('submit', event => {
    event.preventDefault();
    const file = wordForm.elements.file.files[0];
    const replace = !hasBody() || wordForm.elements.placement.value === 'replace';
    if (!file) return;
    convert(async signal => {
      const document = await importWord({
        file, signal, prepareDraft, hasHeadline,
        status: message => showStatus($('#word-status'), message),
      });
      wordDialog.close();
      onImport(document, replace);
    });
  });

  return {
    openMedia,
    openWord() {
      wordForm.reset();
      $('#word-placement').hidden = !hasBody();
      showStatus($('#word-status'), '');
      wordDialog.showModal();
    },
  };
}
