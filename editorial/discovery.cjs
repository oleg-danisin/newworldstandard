const DISCOVERY_LIMITS = Object.freeze({
  searchTitle: 140,
  searchDescription: 320,
  authorUrl: 2048,
  coverAlt: 240,
  takeaways: 4,
  takeawayLength: 280,
  sources: 10,
  sourceTitle: 180,
  sourceUrl: 2048,
});

function text(input, label, limit) {
  if (typeof input !== 'string' || input.length > limit) {
    throw new Error(`${label} must be text of up to ${limit} characters.`);
  }
  return input.trim();
}

function webUrl(value, label, limit) {
  const input = text(value, label, limit);
  if (!input) return '';
  const url = URL.parse(input);
  if (!url || !/^https?:\/\//i.test(input) || url.username || url.password) {
    throw new Error(`${label} must be a public web address starting with https:// or http://.`);
  }
  if (url.href.length > limit) throw new Error(`${label} is too long.`);
  return url.href;
}

function normalizeDiscovery(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Search and discovery details must be an object.');
  }
  const values = {};
  const limits = DISCOVERY_LIMITS;
  const searchTitle = text(input.searchTitle ?? '', 'Search title', limits.searchTitle);
  const searchDescription = text(input.searchDescription ?? '', 'Search description', limits.searchDescription);
  const authorUrl = webUrl(input.authorUrl ?? '', 'Author profile link', limits.authorUrl);
  const coverAlt = text(input.coverAlt ?? '', 'Cover image alt text', limits.coverAlt);
  if (searchTitle) values.searchTitle = searchTitle;
  if (searchDescription) values.searchDescription = searchDescription;
  if (authorUrl) values.authorUrl = authorUrl;
  if (coverAlt) values.coverAlt = coverAlt;

  const takeaways = input.takeaways ?? [];
  if (!Array.isArray(takeaways) || takeaways.length > limits.takeaways) {
    throw new Error(`Add up to ${limits.takeaways} key takeaways.`);
  }
  const keyPoints = takeaways.map(item => text(item, 'Each key takeaway', limits.takeawayLength)).filter(Boolean);
  if (keyPoints.length) values.takeaways = keyPoints;

  const sources = input.sources ?? [];
  if (!Array.isArray(sources) || sources.length > limits.sources) {
    throw new Error(`Add up to ${limits.sources} sources.`);
  }
  const references = sources.map((source, index) => {
    const title = text(source?.title, `Source ${index + 1} name`, limits.sourceTitle);
    const url = webUrl(source?.url, `Source ${index + 1} link`, limits.sourceUrl);
    if (!title || !url) throw new Error(`Add a name and link for source ${index + 1}, or remove it.`);
    return { title, url };
  });
  if (references.length) values.sources = references;
  return values;
}

module.exports = { DISCOVERY_LIMITS, normalizeDiscovery };
