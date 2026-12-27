import { Editor, Mark, Node } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import Placeholder from '@tiptap/extension-placeholder';
import {
  ArrowLeft, ArrowRight, Bold, CircleHelp, Eye, FileText, FileUp, Film, Image as ImageIcon, ImagePlus, Italic, Link, List, ListOrdered,
  LogOut, PanelLeft, Quote, Redo2, RemoveFormatting, Search, Settings2, ShieldCheck, SquarePen, Strikethrough,
  Table2, Tag, Tags, Underline, Undo2, UserPlus, UsersRound, createIcons,
} from 'lucide';
import { createMediaDialogs } from './media-dialogs.js';

const $ = selector => document.querySelector(selector);
const toolbar = $('#format-toolbar');
const tableControls = $('#table-controls');
const textStyle = $('#text-style');
const wordCount = $('#word-count');
const linkDialog = $('#link-dialog');
const linkForm = $('#link-form');
const headingLevels = [2, 3, 4, 5, 6];

const Video = Node.create({
  name: 'articleVideo',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: null },
      label: { default: 'Article video', parseHTML: element => element.getAttribute('aria-label') || 'Article video' },
    };
  },
  parseHTML() { return [{ tag: 'video[src]' }]; },
  renderHTML({ node }) {
    return ['video', { src: node.attrs.src, controls: '', preload: 'metadata', playsinline: '', 'aria-label': node.attrs.label }];
  },
});

const scriptMarks = ['sub', 'sup'].map(tag => Mark.create({
  name: tag,
  parseHTML: () => [{ tag }],
  renderHTML: () => [tag, 0],
}));

const toggles = {
  bold: 'toggleBold', italic: 'toggleItalic', underline: 'toggleUnderline', strike: 'toggleStrike',
  bulletList: 'toggleBulletList', orderedList: 'toggleOrderedList', blockquote: 'toggleBlockquote',
};
function drawIcons() {
  createIcons({ icons: {
    ArrowLeft, ArrowRight, Bold, CircleHelp, Eye, FileText, FileUp, Film, Image: ImageIcon, ImagePlus, Italic, Link, List, ListOrdered,
    LogOut, PanelLeft, Quote, Redo2, RemoveFormatting, Search, Settings2, ShieldCheck, SquarePen, Strikethrough,
    Table2, Tag, Tags, Underline, Undo2, UserPlus, UsersRound,
  }, attrs: { 'aria-hidden': 'true' } });
}

function refreshTools(editor) {
  if (!editor.view) return;
  const editable = editor.isEditable;
  toolbar.hidden = !editable;
  tableControls.hidden = !editable || !editor.isActive('table');
  if (editable) {
    const heading = headingLevels.find(level => editor.isActive('heading', { level }));
    textStyle.value = heading ? `heading-${heading}` : 'paragraph';
    for (const [name, command] of Object.entries(toggles)) {
      const button = toolbar.querySelector(`[data-command="${name}"]`);
      button.disabled = !editor.can()[command]();
      button.setAttribute('aria-pressed', editor.isActive(name));
    }
    for (const command of ['undo', 'redo']) {
      toolbar.querySelector(`[data-command="${command}"]`).disabled = !editor.can()[command]();
    }
    toolbar.querySelector('[data-command="link"]').setAttribute('aria-pressed', editor.isActive('link'));
    toolbar.querySelector('[data-command="table"]').disabled = editor.isActive('table');
  }
  const words = editor.getText().trim().match(/\S+/g)?.length ?? 0;
  wordCount.textContent = `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`;
}

export function createComposer({ onChange, onCoverChange, prepareDraft, hasHeadline, onHeadline }) {
  drawIcons();
  const editor = new Editor({
    element: $('#editor-content'),
    injectCSS: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: headingLevels },
        link: { openOnClick: false, linkOnPaste: true, defaultProtocol: 'https' },
      }),
      Image,
      Video,
      ...scriptMarks,
      TableKit.configure({ table: { resizable: false } }),
      Placeholder.configure({ placeholder: 'Start writing your story…' }),
    ],
    editorProps: { attributes: { class: 'prose', role: 'textbox', 'aria-label': 'Article body', 'aria-multiline': 'true' } },
    onUpdate: onChange,
    onTransaction: ({ editor: updated }) => refreshTools(updated),
  });
  refreshTools(editor);

  const dialogs = createMediaDialogs({
    prepareDraft, hasHeadline, hasBody: () => !editor.isEmpty,
    onInsert(target, src, description) {
      if (target === 'cover') {
        onCoverChange(src);
        return;
      }
      const content = target === 'video'
        ? { type: Video.name, attrs: { src, label: description } }
        : { type: Image.name, attrs: { src, alt: description } };
      editor.chain().focus().insertContentAt(editor.state.selection.to, content).run();
    },
    onImport({ body, headline }, replace) {
      if (!hasHeadline()) onHeadline(headline);
      if (replace) editor.commands.setContent(body);
      else editor.commands.insertContentAt(editor.state.doc.content.size, body);
      editor.commands.focus('end');
    },
  });

  function openLink() {
    if (editor.isActive('link')) editor.commands.extendMarkRange('link');
    const { from, to } = editor.state.selection;
    linkForm.elements.text.value = editor.state.doc.textBetween(from, to, ' ');
    linkForm.elements.url.value = editor.getAttributes('link').href ?? '';
    linkForm.elements.url.setCustomValidity('');
    $('#remove-link').hidden = !editor.isActive('link');
    linkDialog.showModal();
    linkForm.elements[linkForm.elements.text.value ? 'url' : 'text'].focus();
  }

  function command(event) {
    const name = event.target.closest('button[data-command]')?.dataset.command;
    if (!name || !editor.isEditable) return;
    if (name === 'link') return openLink();
    if (name === 'image') return dialogs.openMedia('image');
    if (name === 'video') return dialogs.openMedia('video');
    if (name === 'word') return dialogs.openWord();
    const chain = editor.chain().focus();
    if (name === 'table') return chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    if (name === 'clear') return chain.unsetAllMarks().clearNodes().run();
    chain[toggles[name] ?? name]().run();
  }

  for (const group of [toolbar, tableControls]) {
    group.addEventListener('pointerdown', event => {
      if (event.target.closest('button')) event.preventDefault();
    });
    group.addEventListener('click', command);
  }
  textStyle.addEventListener('change', () => {
    const chain = editor.chain().focus();
    if (textStyle.value === 'paragraph') chain.setParagraph().run();
    else chain.setHeading({ level: Number(textStyle.value.at(-1)) }).run();
  });

  linkForm.elements.url.addEventListener('input', () => linkForm.elements.url.setCustomValidity(''));
  linkForm.addEventListener('submit', event => {
    event.preventDefault();
    const text = linkForm.elements.text.value.trim();
    const raw = linkForm.elements.url.value.trim();
    const href = raw.startsWith('/') && !raw.startsWith('//') ? raw : URL.parse(raw)?.href;
    if (!href || (href !== '/' && !/^(?:\/[^/\\]|https?:\/\/|mailto:)/i.test(href))) {
      linkForm.elements.url.setCustomValidity('Enter a web address beginning with https://, or a site path.');
      linkForm.elements.url.reportValidity();
      return;
    }
    if (!text) return;
    const selected = editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, ' ');
    linkDialog.close();
    if (selected === text) editor.chain().focus().setLink({ href }).run();
    else editor.chain().focus().insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }).run();
  });
  $('#remove-link').addEventListener('click', () => {
    linkDialog.close();
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
  });
  $('#cover-picker').addEventListener('click', () => dialogs.openMedia('cover'));
  $('#clear-cover').addEventListener('click', () => onCoverChange(''));
  linkDialog.querySelector('[data-close]').addEventListener('click', () => linkDialog.close());

  return {
    getHTML: () => editor.isEmpty ? '' : editor.getHTML(),
    setContent: html => {
      editor.commands.setContent(html || '', { emitUpdate: false });
      const { doc, plugins, schema } = editor.state;
      editor.view.updateState(EditorState.create({ doc, plugins, schema }));
      refreshTools(editor);
    },
    setEditable: editable => {
      if (editor.isEditable !== editable) editor.setEditable(editable, false);
      editor.view.dom.setAttribute('aria-readonly', String(!editable));
      refreshTools(editor);
    },
  };
}
