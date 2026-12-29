import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MessageKey } from './catalog';
import { LOCALES, withLocale, type Locale } from './locale';
import { t } from './t';

/**
 * A row's button shows a short label and is named with its row, so a list of
 * them can be told apart. The name has to hold the label as it is shown
 * (WCAG 2.5.3): "click Check now" finds nothing in "Check Acme now" (#798).
 */
const NAMED: ReadonlyArray<readonly [shown: MessageKey, named: MessageKey]> = [
  ['watchlist.checkNow', 'watchlist.checkNamedNow'],
  ['companies.active', 'companies.activeNamed'],
  ['companies.inactive', 'companies.inactiveNamed'],
  ['folders.check', 'folders.checkNamed'],
  ['folders.mapping', 'folders.checkMappingOf'],
  ['common.delete', 'companies.deleteNamed'],
];

test("a row button's name holds the label it shows, in every language", () => {
  for (const code of (Object.keys(LOCALES) as Locale[]).filter((l) => LOCALES[l].stage !== 'internal')) {
    withLocale(code, () => {
      for (const [shown, named] of NAMED) {
        const name = t(named, { name: 'Acme' } as never).toLocaleLowerCase(code);
        const label = t(shown).toLocaleLowerCase(code);
        assert.ok(name.includes(label), `${code} ${named}: "${name}" does not hold "${label}"`);
      }
    });
  }
});
