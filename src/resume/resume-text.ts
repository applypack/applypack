import { extname } from 'node:path';
import { docxToText, ResumeTextError } from './docx-text';
import { pdfToText } from './pdf-text';
import { MAX_INFLATED_PART_BYTES, ZipError, ZipLimitError } from './zip';
import { decodeText } from '../datasets/decode';
import { storableText } from '../text-utils';

export const ACCEPTED_EXTENSIONS = ['.pdf', '.docx', '.md', '.txt'] as const;
const MIN_TEXT_CHARS = 200;

/**
 * Uploaded file → the plain text stored on Resume.text. Throws ResumeTextError with a user-facing message.
 * What comes back is text a database can hold: a NUL out of a PDF's font table or a UTF-16 text file was a
 * 500 at the insert.
 */
export async function extractResumeText(filename: string, bytes: Buffer): Promise<string> {
  return storableText(await readResumeText(filename, bytes));
}

async function readResumeText(filename: string, bytes: Buffer): Promise<string> {
  const ext = extname(filename).toLowerCase();
  let text: string;
  if (ext === '.pdf') {
    // pdfToText enforces its own minimum with a scanned-image hint.
    return pdfToText(bytes);
  } else if (ext === '.docx') {
    try {
      text = docxToText(bytes);
    } catch (err) {
      if (err instanceof ZipLimitError) {
        throw new ResumeTextError('docxTooLarge', { mb: MAX_INFLATED_PART_BYTES / 1024 / 1024 });
      }
      if (err instanceof ZipError) throw new ResumeTextError('notZip');
      throw err;
    }
  } else if (ext === '.md' || ext === '.txt') {
    // Notepad's "Unicode" is UTF-16, and an older editor writes Windows-1251: read as UTF-8 both came out unreadable.
    text = storableText(decodeText(bytes).text).replace(/\r\n/g, '\n').trim();
  } else {
    throw new ResumeTextError('unsupported', { ext: ext || 'none', accepted: ACCEPTED_EXTENSIONS.join(', ') });
  }
  if (text.length < MIN_TEXT_CHARS) {
    throw new ResumeTextError('tooShort', { n: text.length });
  }
  return text;
}
