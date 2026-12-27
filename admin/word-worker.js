import mammoth from 'mammoth';
import { MEDIA_COUNT_LIMIT, STORY_MEDIA_LIMIT, mediaTypes } from '../editorial/media-types.mjs';

self.onmessage = async ({ data: arrayBuffer }) => {
  const images = [];
  let totalBytes = 0;
  try {
    const result = await mammoth.convertToHtml({ arrayBuffer }, {
      includeEmbeddedStyleMap: false,
      styleMap: [
        "p[style-name='Title'] => h1:fresh",
        "p[style-name='Subtitle'] => p:fresh",
        ...Array.from({ length: 9 }, (_, index) => `p[style-name='Heading ${index + 1}'] => h${Math.min(index + 2, 6)}:fresh`),
        "p[style-name='Quote'] => blockquote > p:fresh",
        "p[style-name='Intense Quote'] => blockquote > p:fresh",
        'u => u',
      ],
      convertImage: mammoth.images.imgElement(async image => {
        const type = image.contentType === 'image/jpg' ? 'image/jpeg' : image.contentType;
        const format = mediaTypes.get(type);
        if (format?.kind !== 'image') throw new Error('Word contains an image that needs to be converted to JPEG or PNG.');
        const data = await image.readAsArrayBuffer();
        const bytes = data instanceof ArrayBuffer ? data : new Uint8Array(data).buffer;
        if (bytes.byteLength > format.limit) throw new Error('A Word image is over 4 MB. Compress it in Word and try again.');
        totalBytes += bytes.byteLength;
        if (images.length >= MEDIA_COUNT_LIMIT || totalBytes > STORY_MEDIA_LIMIT) {
          throw new Error('The document exceeds the limit of 20 images or 36 MB of media.');
        }
        const key = `/word-image/${crypto.randomUUID()}`;
        images.push({ key, type, bytes });
        return { src: key };
      }),
    });
    const error = result.messages.find(message => message.type === 'error');
    if (error) throw new Error(error.message);
    self.postMessage({ html: result.value, images }, images.map(image => image.bytes));
  } catch (error) {
    self.postMessage({ error: error.message || 'The Word document could not be read.' });
  }
};
