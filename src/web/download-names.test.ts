import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/*
 * A header value is bytes: Node refuses a file name with a letter past
 * U+00FF, and the request ends as a 500. "Резюме.docx" could be uploaded and
 * not downloaded again (found live, 2026-12-07). Every download therefore
 * names its file through contentDisposition(), which writes both forms.
 */
test('every download names its file through contentDisposition()', () => {
  const dir = join(__dirname, 'routes');
  const raw: string[] = [];
  for (const file of readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.'))) {
    readFileSync(join(dir, file), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (line.includes('Content-Disposition') && !line.includes('contentDisposition(')) raw.push(`${file}:${i + 1}`);
      });
  }
  assert.deepEqual(raw, []);
});
