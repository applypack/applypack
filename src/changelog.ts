/*
 * CHANGELOG.md as the dashboard's "What's new" reads it. Pure: the text comes
 * in as an argument. The file is Keep a Changelog — `## [2.71.0] — date`,
 * `### Added`, bullets whose wrapped lines are indented — and it is written
 * by hand, so anything the reader does not know is kept as text, never
 * dropped: a sentence under a heading is a note, a line it cannot place joins
 * the paragraph above it.
 */

export interface ReleaseSection {
  /** "Added", "Changed", "Fixed" …; empty when the bullets stand right under the version. */
  heading: string;
  /** Sentences that stand above the bullets ("The rest of #770:"). */
  notes: string[];
  items: string[];
}

export interface Release {
  version: string;
  /** The day as the file writes it (`2026-11-15`), or null when it gives none. */
  date: string | null;
  sections: ReleaseSection[];
}

const VERSION_RE = /^## \[(\d+\.\d+\.\d+)\](?:\s*[—–-]\s*(\d{4}-\d{2}-\d{2}))?/;
const HEADING_RE = /^### (.+)$/;
const BULLET_RE = /^[-*] (.+)$/;
/** The compare links at the foot of the file: `[0.2.1]: https://…`. */
const LINK_DEFINITION_RE = /^\[[^\]]+\]:\s/;

/** At most `limit` releases, newest first — the order the file keeps. */
export function parseChangelog(text: string, limit = Infinity): Release[] {
  const releases: Release[] = [];
  let release: Release | null = null;
  let section: ReleaseSection | null = null;
  // The paragraph a wrapped line continues: the last bullet, or the last note.
  let open: 'item' | 'note' | null = null;

  const sectionOf = (r: Release): ReleaseSection => {
    if (!section) {
      section = { heading: '', notes: [], items: [] };
      r.sections.push(section);
    }
    return section;
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const version = VERSION_RE.exec(line);
    if (version) {
      if (releases.length === limit) break;
      release = { version: version[1]!, date: version[2] ?? null, sections: [] };
      releases.push(release);
      section = null;
      open = null;
      continue;
    }
    if (!release || LINK_DEFINITION_RE.test(line)) continue;
    const heading = HEADING_RE.exec(line);
    if (heading) {
      section = { heading: heading[1]!.trim(), notes: [], items: [] };
      release.sections.push(section);
      open = null;
      continue;
    }
    const words = line.trim();
    if (words.length === 0) {
      open = null;
      continue;
    }
    const s = sectionOf(release);
    const bullet = BULLET_RE.exec(words);
    if (bullet) {
      s.items.push(bullet[1]!);
      open = 'item';
    } else if (open === 'item') {
      s.items[s.items.length - 1] += ` ${words}`;
    } else if (open === 'note') {
      s.notes[s.notes.length - 1] += ` ${words}`;
    } else {
      s.notes.push(words);
      open = 'note';
    }
  }
  return releases.map((r) => ({ ...r, sections: r.sections.filter((s) => s.items.length > 0 || s.notes.length > 0) }));
}

export interface InlinePart {
  kind: 'text' | 'strong' | 'code';
  text: string;
}

const INLINE_RE = /\*\*([^*]+)\*\*|`([^`]+)`/g;
const LINK_RE = /\[([^\]]+)\]\((?:[^)]+)\)/g;

/**
 * A changelog line as the page draws it: `**bold**` and `` `code` `` are
 * kept, a link keeps its words and loses its address — nothing in the file
 * becomes markup or a link by itself.
 */
export function inlineParts(text: string): InlinePart[] {
  const plain = text.replace(LINK_RE, '$1');
  const parts: InlinePart[] = [];
  let at = 0;
  for (const m of plain.matchAll(INLINE_RE)) {
    if (m.index > at) parts.push({ kind: 'text', text: plain.slice(at, m.index) });
    parts.push(m[1] !== undefined ? { kind: 'strong', text: m[1] } : { kind: 'code', text: m[2]! });
    at = m.index + m[0].length;
  }
  if (at < plain.length) parts.push({ kind: 'text', text: plain.slice(at) });
  return parts;
}
