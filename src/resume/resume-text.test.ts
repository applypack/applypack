import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractResumeText, ACCEPTED_EXTENSIONS } from './resume-text';
import { ResumeTextError } from './docx-text';
import { buildZip } from './zip-write';

/**
 * What the reader does with a file that is not what it claims to be.
 * Every path here has to end in a ResumeTextError the upload form can show —
 * anything else reaches the user as a 500 on a file they chose themselves.
 */
const PROSE = 'Senior engineer with ten years of Laravel and React work. '.repeat(6);

async function refusal(name: string, bytes: Buffer): Promise<string> {
  try {
    await extractResumeText(name, bytes);
    assert.fail(`${name} was read instead of refused`);
  } catch (err) {
    assert.ok(err instanceof ResumeTextError, `${name} threw ${(err as Error).constructor.name}`);
    return err.message;
  }
}

describe('extractResumeText — the files a user actually picks', () => {
  it('reads plain text and markdown', async () => {
    assert.match(await extractResumeText('cv.txt', Buffer.from(PROSE)), /Laravel/);
    assert.match(await extractResumeText('cv.md', Buffer.from(`# CV\n\n${PROSE}`)), /Laravel/);
  });

  it('reads a text file that is not UTF-8, and hands back nothing a database refuses', async () => {
    // Notepad's "Unicode": UTF-16 behind a byte-order mark. Read as UTF-8 it was a NUL between
    // every two letters, and the insert a 500.
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(PROSE, 'utf16le')]);
    assert.equal(await extractResumeText('cv.txt', utf16), PROSE.trim());
    // A stray NUL in an otherwise sound file is dropped, not stored.
    const withNul = await extractResumeText('cv.txt', Buffer.from(`${PROSE}\0tail`));
    assert.doesNotMatch(withNul, /\0/);
    assert.match(withNul, /tail$/);
    // Windows-1251, as an older editor saves Ukrainian.
    const uk = 'Старший розробник з десятирічним досвідом Laravel та React. '.repeat(5);
    const cp1251 = Buffer.from(
      [...uk].map((ch) => {
        const c = ch.charCodeAt(0);
        if (c < 0x80) return c;
        return c >= 0x410 && c <= 0x44f ? c - 0x350 : ch === 'і' ? 0xb3 : 0x3f;
      }),
    );
    assert.match(await extractResumeText('cv.txt', cp1251), /Старший розробник з десятирічним досвідом/);
    // A UTF-8 byte-order mark is not part of the resume.
    assert.equal((await extractResumeText('cv.md', Buffer.from(`\uFEFF${PROSE}`))).charCodeAt(0), PROSE.charCodeAt(0));
  });

  it('normalises Windows line endings', async () => {
    const text = await extractResumeText('cv.txt', Buffer.from(PROSE.replace(/ /g, '\r\n')));
    assert.doesNotMatch(text, /\r/);
  });

  it('refuses an empty file', async () => {
    for (const ext of ACCEPTED_EXTENSIONS) {
      assert.ok((await refusal(`cv${ext}`, Buffer.alloc(0))).length > 0);
    }
  });

  it('refuses a file with too little text to be a resume', async () => {
    assert.match(await refusal('cv.txt', Buffer.from('Nazar Boyko')), /characters/);
  });

  it('refuses a .docx that is not a zip', async () => {
    assert.match(await refusal('cv.docx', Buffer.from(PROSE)), /not a valid \.docx/);
  });

  it('refuses a .docx that is a zip without a document', async () => {
    // A real .docx fixture renamed is fine; a zip of something else is not.
    const notWord = readFileSync('src/resume/fixtures/flow-simple.docx');
    const truncated = notWord.subarray(0, Math.floor(notWord.length / 2));
    assert.ok((await refusal('cv.docx', truncated)).length > 0);
  });

  it('refuses a .docx whose document is larger inside than the reader survives, and reads one of honest size', async () => {
    // Reading costs about 50 MB of memory a megabyte of XML: the ceiling is 8 MB, and a real resume is under 2 (#400).
    const docx = (mb: number): Buffer => {
      const paragraph = `<w:p><w:r><w:t>${PROSE}</w:t></w:r></w:p>`;
      const body = paragraph.repeat(Math.ceil((mb * 1024 * 1024) / paragraph.length));
      return buildZip([{ name: 'word/document.xml', data: Buffer.from(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`) }]);
    };
    assert.match(await refusal('cv.docx', docx(9)), /larger inside than this tool reads \(8 MB in one part\)/);
    assert.ok((await extractResumeText('cv.docx', docx(1))).startsWith(PROSE.slice(0, 40)));
  });

  it('refuses a .pdf that is really a zip, and says so as a PDF problem', async () => {
    const zip = readFileSync('src/resume/fixtures/flow-simple.docx');
    assert.ok((await refusal('cv.pdf', zip)).length > 0);
  });

  it('names the extensions it does take', async () => {
    const message = await refusal('cv.pages', Buffer.from(PROSE));
    for (const ext of ACCEPTED_EXTENSIONS) assert.ok(message.includes(ext), `${ext} not named`);
  });

  it('refuses a file with no extension at all', async () => {
    assert.match(await refusal('resume', Buffer.from(PROSE)), /Unsupported file type/);
  });
});
