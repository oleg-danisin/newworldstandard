# Search and AI discovery

Google builds its generative search features on its core Search systems. Its current guidance emphasizes original, useful reporting, important information in visible text, clear sourcing, and author background. Bing also calls out clear headings, evidence, and links that help readers verify claims. [Google AI search guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide) · [Google attribution guidance](https://developers.google.com/search/docs/fundamentals/gen-ai-attribution-factuality) · [Bing AI Performance guidance](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/)

## What editors enter

| Field | Guidance | Published output |
| --- | --- | --- |
| Search title | Write a unique, concise title that accurately describes the story. The headline is the default. | Page title and social preview title |
| Search description | Summarize what the reader will learn in one or two sentences. The deck is the default. | Meta description and social preview description |
| Author profile link | Link to a public page that identifies the author and gives readers context about their work. | Linked byline and `NewsArticle.author.url` |
| Cover image alt text | Describe the meaningful part of the image in the context of the story. Leave it blank for a decorative image. | Image alt text and cover descriptions in social metadata |
| Key takeaways | Add up to four brief points supported by the story. Put a distinct fact or finding on each line. | Visible list near the start of the article |
| Sources | Name each public source and link directly to it. Prefer original documents, datasets, reporting, and research. | Visible source links and Schema.org `citation` entries |

The search preview illustrates the supplied metadata. Google can choose a different title or snippet based on the page and query. Use the body editor to link evidence at the relevant claim and to summarize essential information from images or video in text. [Title links](https://developers.google.com/search/docs/appearance/title-link) · [Snippets](https://developers.google.com/search/docs/appearance/snippet) · [Article structured data](https://developers.google.com/search/docs/appearance/structured-data/article) · [Image guidance](https://developers.google.com/search/docs/appearance/google-images) · [Schema.org citation](https://schema.org/citation)

## What the site handles

The build supplies the canonical article URL, publication date, sitemap entry, and `NewsArticle` structured data from the published story. Draft previews require staff access and carry `noindex` directives. Use a relevant, high-resolution cover for news discovery when one is available. [Google article image guidance](https://developers.google.com/search/docs/appearance/structured-data/article) · [Google Discover guidance](https://developers.google.com/search/docs/appearance/google-discover)

Crawl permissions and performance measurement belong at the site level. Choose the site’s ChatGPT Search crawl policy separately from its training crawl policy. Use Search Console and Bing Webmaster Tools to monitor how published stories appear and are cited. [OpenAI crawler controls](https://developers.openai.com/api/docs/bots) · [Google generative AI reporting](https://developers.google.com/search/blog/2026/12/search-generative-ai-insights) · [Bing AI Performance](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/)
