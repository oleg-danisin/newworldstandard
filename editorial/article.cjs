const SITE = 'https://newworldstandard.com';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COVER = /^\/images\/articles\/[a-z0-9][a-z0-9._/-]*\.(?:avif|gif|jpe?g|png|webp)$/i;
const CATEGORIES = ['Ideas', 'Opinion', 'World', 'Politics', 'Society', 'Science & Health', 'Technology', 'Long Reads'];

function slugify(value) {
  return value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function validCover(value) {
  return COVER.test(value) && !value.split('/').some(segment => segment === '..' || segment === '.');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

module.exports = { SITE, SLUG, CATEGORIES, slugify, validCover, escapeHtml };
