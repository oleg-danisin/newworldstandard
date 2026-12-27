import { convertWord } from '../editorial/word-conversion.mjs';

self.onmessage = async ({ data: arrayBuffer }) => {
  try {
    const result = await convertWord({ arrayBuffer });
    self.postMessage(result, result.images.map(image => image.bytes));
  } catch (error) {
    self.postMessage({ error: error.message || 'The Word document could not be read.' });
  }
};
