import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishEdits, gateActions, gateRemovals, hasCheckNote, instructionIn, splitRefusal, titleOverHeadline, type GateSources } from './replacement-gate';
import { structureFromText } from './structure-from-text';
import { readKeywords, readRemovals, type MatchAction, type MatchKeyword, type MatchRemoval } from './prompts';

const RESUME = [
  'Alex Example — Senior Backend Engineer',
  'Skills: PHP 8, Laravel, Docker, MySQL',
  '- Designed Laravel payment workflows processing $4M/month, cutting failed checkouts 18%.',
  '- Led migration of the monolith to services; release time fell from 2 weeks to 2 days.',
].join('\n');

const POSTING = 'Senior Backend Engineer (B2B SaaS)\nNode.js and TypeScript services for a fintech platform, East Coast hours.';

/** Through the schema, the way every keyword reaches the gate in production. */
const keyword = (over: Partial<MatchKeyword> & { term: string }): MatchKeyword =>
  readKeywords([{ priority: 1, requirement: 'must', primary: false, status: 'present', aliases: [], ...over }])[0]!;

const action = (over: Partial<MatchAction>): MatchAction => ({
  section: 'experience',
  where: 'first bullet',
  what: 'Reword it.',
  why: 'serves the posting',
  priority: 'high',
  quote: null,
  replacement: null,
  insert_after: null,
  ...over,
});

/** Through the schema, the way every removal reaches the gate in production. */
const removal = (over: Partial<MatchRemoval>): MatchRemoval =>
  readRemovals([{ section: 'skills', where: 'Skills line', what: 'Drop the noise.', why: 'reads cleaner', quote: null, ...over }])[0]!;

async function sources(over: Partial<GateSources> = {}): Promise<GateSources> {
  // The real browser matcher, loaded the way keyword-matcher.ts loads it.
  // @ts-expect-error — plain JS with no declaration file.
  const matcher = (await import('../web/public/target.mjs')) as GateSources['matcher'];
  return { resumeText: RESUME, posting: POSTING, facts: [], keywords: [], matcher, ...over };
}

test('an invented figure blocks; a figure the resume carries passes', async () => {
  const src = await sources();
  const invented = action({ quote: 'Led migration of the monolith to services', replacement: 'Led migration of the monolith to services, cutting infrastructure cost 40%.' });
  const real = action({ quote: 'Designed Laravel payment workflows', replacement: 'Owned Laravel payment workflows processing $4M/month.' });
  const out = gateActions([invented, real], src);
  assert.equal(out.blocked, 1);
  assert.equal(out.actions[0]!.replacement, null, 'the blocked wording is gone');
  assert.match(out.actions[0]!.why, /not applied — .*40%/);
  assert.equal(out.actions[1]!.replacement, 'Owned Laravel payment workflows processing $4M/month.');
  assert.equal(out.actions[1]!.why, 'serves the posting', 'a clean pass leaves why alone');
});

test('the posting is a source: its vocabulary is not an invented employer', async () => {
  const src = await sources();
  const out = gateActions(
    [action({ quote: 'Senior Backend Engineer', replacement: 'Senior Backend Engineer for B2B SaaS, available for East Coast hours' })],
    src,
  );
  assert.equal(out.blocked, 0, out.actions[0]!.why);
});

test('a replacement may not introduce a keyword the resume has no evidence for', async () => {
  const src = await sources({
    keywords: [keyword({ term: 'Node.js', status: 'cannot_claim', primary: true })],
  });
  const out = gateActions(
    [action({ quote: 'Led migration of the monolith to services', replacement: 'Led migration of the monolith to Node.js services.' })],
    src,
  );
  assert.equal(out.blocked, 1);
  assert.match(out.actions[0]!.why, /claims "Node\.js"/);
});

test('an unconfirmed keyword warns rather than blocks — the confirm flow comes first', async () => {
  const src = await sources({ keywords: [keyword({ term: 'Kubernetes', status: 'ask_user', requirement: 'preferred' })] });
  const out = gateActions(
    [action({ quote: 'Led migration of the monolith to services', replacement: 'Led migration of the monolith to services on Kubernetes.' })],
    src,
  );
  assert.equal(out.blocked, 0);
  assert.equal(out.warned, 1);
  assert.match(out.actions[0]!.why, /check: says "Kubernetes"/);
  assert.equal(out.actions[0]!.replacement, 'Led migration of the monolith to services on Kubernetes.');
});

test('KEEP WANTED KEYWORDS: losing a must-have blocks, losing a nice-to-have warns', async () => {
  const src = await sources({
    keywords: [
      keyword({ term: 'Docker', requirement: 'must' }),
      keyword({ term: 'MySQL', requirement: 'nice', priority: 3 }),
    ],
  });
  const out = gateActions(
    [
      action({ quote: 'Skills: PHP 8, Laravel, Docker, MySQL', replacement: 'Skills: PHP 8, Laravel, MySQL' }),
      action({ quote: 'Skills: PHP 8, Laravel, Docker, MySQL', replacement: 'Skills: PHP 8, Laravel, Docker' }),
    ],
    src,
  );
  assert.equal(out.blocked, 1);
  assert.equal(out.warned, 1);
  assert.equal(out.actions[0]!.replacement, null);
  assert.match(out.actions[0]!.why, /drops "Docker", a must-have/);
  assert.equal(out.actions[1]!.replacement, 'Skills: PHP 8, Laravel, Docker');
  assert.match(out.actions[1]!.why, /check: drops "MySQL"/);
});

test('a pre-ADR-0012 keyword with no level reads as preferred, so losing it warns', async () => {
  // The schema defaults a missing level to "preferred" whatever the priority;
  // the gate never sees an undefined level, and a lost preferred term is a note.
  const src = await sources({ keywords: [keyword({ term: 'Docker', requirement: undefined, priority: 1 })] });
  const out = gateActions([action({ quote: 'Skills: PHP 8, Laravel, Docker, MySQL', replacement: 'Skills: PHP 8, Laravel, MySQL' })], src);
  assert.equal(out.blocked, 0);
  assert.equal(out.warned, 1);
});

test('an addition replaces nothing, so it cannot lose a keyword', async () => {
  const src = await sources({ keywords: [keyword({ term: 'Docker', requirement: 'must' })] });
  const out = gateActions(
    [action({ quote: null, insert_after: 'Skills: PHP 8, Laravel, Docker, MySQL', replacement: 'Ran the Laravel services in Docker on MySQL.' })],
    src,
  );
  assert.equal(out.blocked, 0);
  assert.equal(out.warned, 0);
});

test('actions without a replacement pass through untouched, and the wording is plain-punctuated', async () => {
  const src = await sources();
  const bare = action({ what: 'Cut to four bullets.' });
  const curly = action({ quote: 'Senior Backend Engineer', replacement: 'Senior Backend Engineer — “payments”' });
  const out = gateActions([bare, curly], src);
  assert.deepEqual(out.actions[0], bare);
  assert.equal(out.actions[1]!.replacement, 'Senior Backend Engineer - "payments"');
});

test('a removal quote covering a wanted keyword loses its quote, keeps its advice', async () => {
  // The live failure (match 13): the model advised dropping three of six
  // frameworks and quoted the whole line, React and Vue.js inside it.
  const src = await sources({
    resumeText: 'Skills: Symfony, React, Vue, Laravel, Lumen, Phalcon',
    keywords: [
      keyword({ term: 'React', requirement: 'must', primary: true }),
      keyword({ term: 'Vue.js', requirement: 'must', aliases: ['Vue'] }),
    ],
  });
  const out = gateRemovals([removal({ quote: 'Symfony, React, Vue, Laravel, Lumen, Phalcon' })], src);
  assert.equal(out.blocked, 1);
  assert.equal(out.removals[0]!.quote, null, 'nothing is struck through or deletable in one press');
  assert.match(out.removals[0]!.why, /not applied — .*"React"/);
  assert.match(out.removals[0]!.what, /Drop the noise/, 'the advice survives');
});

test('a removal quote covering a lighter wanted keyword warns but stays applicable', async () => {
  const src = await sources({
    resumeText: 'Skills: Symfony, Phalcon, Memcached',
    keywords: [keyword({ term: 'Memcached', requirement: 'nice' })],
  });
  const out = gateRemovals([removal({ quote: 'Symfony, Phalcon, Memcached' })], src);
  assert.equal(out.blocked, 0);
  assert.equal(out.warned, 1);
  assert.equal(out.removals[0]!.quote, 'Symfony, Phalcon, Memcached');
  assert.match(out.removals[0]!.why, /check: .*"Memcached"/);
});

const AI_LINE = 'OpenAI, Claude, AWS Bedrock, Prompt Engineering, RAG, Vector Search, AI Agents, LLM Integrations, Cursor, Windsurf, AI Security & Code Analysis';

test('a removal may not take the whole line that shows a must-have it never spells (#350)', async () => {
  // The live case: "AI tooling" (must, to add) is shown by the AI line; the report cut that line whole,
  // and Apply all then wrote the term onto "Blade, Twig, Jira, …" with nothing behind it.
  const tooling = keyword({ term: 'AI tooling', status: 'add', where: 'Key Skills AI/LLM Automation section; eleven tools named' });
  for (const line of [`AI / LLM Automation: ${AI_LINE}`, `AI / LLM Automation | ${AI_LINE}`]) {
    const src = await sources({ resumeText: ['Key Skills', line, 'Others: Blade, Twig, Jira, ORM'].join('\n'), keywords: [tooling] });
    const out = gateRemovals([removal({ where: 'Key Skills, AI / LLM Automation line', quote: AI_LINE })], src);
    assert.equal(out.blocked, 1, line);
    assert.equal(out.removals[0]!.quote, null);
    assert.match(out.removals[0]!.why, /not applied — this line is what shows "AI tooling", a must-have/);
    assert.match(out.removals[0]!.what, /Drop the noise/, 'the advice survives');
  }
});

test('the live comparison: a PDF skills table has no label on the line, and the removal names it', async () => {
  // Resume 1 as its PDF reads: the labels in one stack, the value lines in another.
  const resumeText = [
    'Laravel, Symfony, React, Vue, Node, Lumen, Phalcon, Zend Framework 2',
    'MySQL, PostgreSQL, MongoDB, DynamoDB, SQL Server, Redis, Memcached',
    AI_LINE,
    'MVC, MVVM, HMVC, Microservices, EDA, SOA, DDD, Lucid',
  ].join('\n');
  const src = await sources({
    resumeText,
    keywords: [keyword({ term: 'AI tooling', status: 'add', where: 'Key Skills AI/LLM Automation section; V Shred and Vodwork bullets (Cursor, Windsurf, Claude)' })],
  });
  const cut = removal({ where: 'Key Skills, AI / LLM Automation line', quote: AI_LINE, why: "line is dense and duplicative; posting only needs 'AI tooling' evidenced" });
  const out = gateRemovals([cut], src);
  assert.equal(out.blocked, 1);
  assert.equal(out.removals[0]!.quote, null);
  assert.match(out.removals[0]!.why, /not applied — this line is what shows "AI tooling"/);
  // Another line of the same table is nobody's evidence.
  const other = gateRemovals([removal({ where: 'Key Skills, Architecture line', quote: 'MVC, MVVM, HMVC, Microservices, EDA, SOA, DDD, Lucid' })], src);
  assert.equal(other.blocked + other.warned, 0);
});

test('a bullet is not a named line: only what it spells protects it', async () => {
  const bullet = 'Decreased the data logs storing algorithm from quadratic to linear.';
  const src = await sources({
    resumeText: ['Vodwork', `- ${bullet}`].join('\n'),
    keywords: [keyword({ term: 'AI tooling', status: 'add', where: 'V Shred and Vodwork bullets (Cursor, Windsurf, Claude)' })],
  });
  const out = gateRemovals([removal({ section: 'experience', where: 'Vodwork bullet', quote: bullet })], src);
  assert.equal(out.blocked + out.warned, 0);
  assert.equal(out.removals[0]!.quote, bullet);
});

test('part of that line may still go: what is left shows what the line showed', async () => {
  const src = await sources({
    resumeText: `AI / LLM Automation: ${AI_LINE}`,
    keywords: [keyword({ term: 'AI tooling', status: 'add', where: 'Key Skills AI/LLM Automation section' })],
  });
  const out = gateRemovals([removal({ quote: 'Cursor, Windsurf' })], src);
  assert.equal(out.blocked, 0);
  assert.equal(out.warned, 0);
  assert.equal(out.removals[0]!.quote, 'Cursor, Windsurf');
});

test('a whole line nobody points at, or one that shows a lighter term, is not held', async () => {
  const text = ['Legacy: Phalcon, Zend Framework 2, Bower', `AI / LLM Automation: ${AI_LINE}`].join('\n');
  const elsewhere = await sources({
    resumeText: text,
    keywords: [keyword({ term: 'AI tooling', status: 'add', where: 'Key Skills AI/LLM Automation section' })],
  });
  const legacy = gateRemovals([removal({ quote: 'Phalcon, Zend Framework 2, Bower' })], elsewhere);
  assert.equal(legacy.blocked + legacy.warned, 0);
  assert.equal(legacy.removals[0]!.quote, 'Phalcon, Zend Framework 2, Bower');

  const lighter = await sources({
    resumeText: text,
    keywords: [keyword({ term: 'AI tooling', status: 'add', requirement: 'nice', where: 'AI / LLM Automation line' })],
  });
  const warned = gateRemovals([removal({ quote: AI_LINE })], lighter);
  assert.equal(warned.blocked, 0);
  assert.equal(warned.warned, 1);
  assert.match(warned.removals[0]!.why, /check: this line is what shows "AI tooling", which this posting asks for/);
});

test('a label too short to mean anything holds nothing', async () => {
  const src = await sources({
    resumeText: 'CI: Jenkins, CircleCI, Travis',
    keywords: [keyword({ term: 'Deployment automation', status: 'add', where: 'CI/CD pipelines across roles' })],
  });
  assert.equal(gateRemovals([removal({ quote: 'Jenkins, CircleCI, Travis' })], src).blocked, 0);
});

test('a removal quote reaching the contact line is blocked whatever it aimed at', async () => {
  const src = await sources({ keywords: [] });
  const out = gateRemovals(
    [removal({ section: 'format', quote: 'Austin, TX 78701 · alex@example.com · +1 512 555 0134' })],
    src,
  );
  assert.equal(out.blocked, 1);
  assert.equal(out.removals[0]!.quote, null);
  assert.match(out.removals[0]!.why, /keep the email and phone/);
});

test('a removal of genuine noise passes untouched', async () => {
  const src = await sources({ keywords: [keyword({ term: 'React', requirement: 'must', primary: true })] });
  const clean = removal({ section: 'summary', quote: 'References available on request', what: 'Delete it.' });
  const out = gateRemovals([clean, removal({ quote: null })], src);
  assert.equal(out.blocked, 0);
  assert.equal(out.warned, 0);
  assert.deepEqual(out.removals, [clean, removal({ quote: null })]);
});

test('a keyword the resume still carries elsewhere is not lost, so the rewrite stands', async () => {
  // The live case: the bullet's only "SQL" was the phrase "SQL injection", and
  // the skills line carries SQL too — blocking the rewrite protected nothing.
  const src = await sources({
    resumeText: ['Skills: PHP, SQL, PGSQL', '- Combined Snyk with static analysis to prevent SQL injection.'].join('\n'),
    keywords: [keyword({ term: 'SQL', requirement: 'must', primary: true })],
  });
  const out = gateActions(
    [action({ quote: 'Combined Snyk with static analysis to prevent SQL injection.', replacement: 'Hardened the checkout flow against injection and input-handling flaws.' })],
    src,
  );
  assert.equal(out.blocked, 0);
  assert.equal(out.warned, 1);
  assert.match(out.actions[0]!.why, /the resume still has it elsewhere/);
  assert.equal(out.actions[0]!.replacement, 'Hardened the checkout flow against injection and input-handling flaws.');
});

test('the last occurrence of a must-have still blocks', async () => {
  const src = await sources({
    resumeText: '- Built Laravel payment workflows on MySQL.',
    keywords: [keyword({ term: 'MySQL', requirement: 'must', primary: true })],
  });
  const out = gateActions(
    [action({ quote: 'Built Laravel payment workflows on MySQL.', replacement: 'Built Laravel payment workflows.' })],
    src,
  );
  assert.equal(out.blocked, 1);
  assert.match(out.actions[0]!.why, /drops "MySQL", a must-have/);
});

test('the posted title may be written on the headline and in the summary, nowhere else', async () => {
  const src = await sources({
    resumeText: 'Alex Example — Senior Backend Engineer',
    // Priority 2 is the posted job title (RULE_KEYWORDS); it is a label, not a skill.
    keywords: [keyword({ term: 'Web Developer', priority: 2, requirement: 'context', status: 'cannot_claim' })],
  });
  const retitle = { quote: 'Senior Backend Engineer', replacement: 'Web Developer — Full-Stack (PHP, Laravel)' };
  assert.equal(gateActions([action({ section: 'title', ...retitle })], src).blocked, 0);
  assert.equal(gateActions([action({ section: 'summary', ...retitle })], src).blocked, 0);
  const inABullet = gateActions([action({ section: 'experience', ...retitle })], src);
  assert.equal(inABullet.blocked, 1, 'claiming the title inside a role is a different thing');
  assert.match(inABullet.actions[0]!.why, /claims "Web Developer"/);
});

test('a refusal is read back off why, and only off a refused wording', async () => {
  const src = await sources({
    keywords: [keyword({ term: 'PHP' }), keyword({ term: 'Java', requirement: 'context', status: 'cannot_claim' })],
  });
  // The live case: the posting's "PHP and/or Java" mirrored into a PHP resume's summary.
  const [refused] = gateActions(
    [action({ section: 'summary', why: 'summary graded partial', quote: 'Senior Backend Engineer', replacement: 'Senior PHP/Java engineer building payment workflows.' })],
    src,
  ).actions;
  assert.deepEqual(splitRefusal(refused!), {
    why: 'summary graded partial',
    refusal: 'claims "Java", which this resume has no evidence for',
  });
  // A warning keeps its wording, so there is nothing to write again.
  const warned = action({ why: 'serves the posting · check: drops "SQL"', replacement: 'Kept wording.' });
  assert.deepEqual(splitRefusal(warned), { why: warned.why, refusal: null });
  // An instruction with no wording was never refused.
  assert.equal(splitRefusal(action({ why: 'reorder the bullets' })).refusal, null);
});

test('a note to the writer is not resume text: the four wordings stored on real comparisons', () => {
  for (const wording of [
    'Tracked and prioritized work using JIRA in Agile/Scrum sprints (ask the candidate to confirm which role used JIRA)',
    'Personal interest: active follower of crypto markets, investing, and personal finance trends (ask the candidate for the real detail)',
    'Ask the candidate: did any AWS work at V Shred or Vodwork use Lambda or a serverless design (vs. EC2/RDS)? If yes, add a bullet describing it.',
    'Architected an AI-powered RAG chat/voice support bot using vector search and LLM APIs, reducing support workload by 20% - ask the candidate whether Elasticsearch backed the vector store.',
    'Built and maintained Node.js services alongside the Laravel backend to support payment workflows, ask the candidate for the real scope/number.',
  ]) {
    assert.match(instructionIn(wording) ?? '', /ask the candidate/i, wording);
  }
});

test('a slot left to fill in, a placeholder figure and a question are notes too', () => {
  const notes: [string, string][] = [
    ['Cut checkout latency by [add your real number] with Redis caching.', '[add your real number]'],
    ['Reduced deploy time by XX% with GitHub Actions.', 'XX%'],
    ['Cut largest-contentful-paint from Xs to Ys on the storefront.', 'from Xs to Ys'],
    ['Grew revenue to $XXk a month.', '$XXk'],
    ['Led the migration to Kubernetes (confirm the cluster size).', '(confirm the cluster size)'],
    ['Owned the billing roadmap. TBD', 'TBD'],
    ['Owned the cloud bill. Did this role use Terraform? Name it here.', 'Did this role use Terraform?'],
    ['Shipped the payments API; if yes, add the volume it handled.', 'if yes, add'],
  ];
  for (const [wording, span] of notes) assert.equal(instructionIn(wording), span, wording);
});

test('resume text that only looks like a note passes', () => {
  for (const wording of [
    'Fixed N+1 queries across the Laravel API, cutting page load 40%.',
    'Built payments (check processing, ACH) for 12 regional banks.',
    'Wrote CRUD endpoints (insert, update, delete) for the orders API.',
    'Ran the KYC pipeline (verify, screen, onboard) for three banks.',
    'Shipped add-on billing (add to cart, upsell) for the storefront.',
    'Improved the candidate experience for a recruiting platform with 2M users.',
    'Asked to lead the user research guild after six months.',
    'Built a to-do app in React Native; 4.8 stars on the App Store.',
    'Ran X (Twitter) and LinkedIn campaigns for a Y Combinator startup.',
    'Senior Backend Engineer (PHP/Laravel) - Remote',
    'Maintained https://example.com/search?q=php for the docs team.',
  ]) {
    assert.equal(instructionIn(wording), null, wording);
  }
});

test("a span the quoted line already had is the candidate's own text", () => {
  const quote = 'Maintainer of [laravel-queues], a package with 3k stars.';
  assert.equal(instructionIn('Maintainer of [laravel-queues], a Laravel package with 3k stars.', quote), null);
  assert.equal(instructionIn('Maintainer of [laravel-queues] with [X] stars.', quote), '[X]');
  assert.equal(instructionIn('Why PHP? Because it ships.', 'Why PHP? It ships.'), null);
});

test('a wording of brackets and nothing else is read in a blink', () => {
  const started = Date.now();
  assert.equal(instructionIn('['.repeat(40_000) + '?x'.repeat(40_000)) === null, true);
  assert.ok(Date.now() - started < 500);
});

test('the gate refuses a note to the writer and says so first', async () => {
  const src = await sources();
  const out = gateActions(
    [
      action({
        quote: 'Led migration of the monolith to services',
        replacement: 'Led migration of the monolith to services (ask the candidate to confirm the team size).',
      }),
    ],
    src,
  );
  assert.equal(out.blocked, 1);
  assert.equal(out.actions[0]!.replacement, null);
  assert.equal(
    splitRefusal(out.actions[0]!).refusal,
    '"ask the candidate" is a note to the writer, not resume text',
  );
});

test('a check note is read off a wording the gate let through, and only its own', async () => {
  const src = await sources({ keywords: [keyword({ term: 'Kubernetes', status: 'ask_user', requirement: 'preferred' })] });
  const [warned, clean] = gateActions(
    [
      action({ quote: 'Led migration of the monolith to services', replacement: 'Led migration of the monolith to services on Kubernetes.' }),
      action({ quote: 'Designed Laravel payment workflows', replacement: 'Owned Laravel payment workflows processing $4M/month.' }),
    ],
    src,
  ).actions;
  assert.equal(hasCheckNote(warned!), true);
  assert.equal(hasCheckNote(clean!), false);
});

// #591: the resume's title opens its contact line, and the title action added a second headline above it.
const HEADED = [
  '# Alex Rivera',
  'Senior Backend Engineer · Austin, TX · alex.rivera@example.com · (512) 555-0147',
  '',
  '## Summary',
  'Backend engineer with 8 years building Node.js services.',
].join('\n');

test('a title action that adds a headline rewrites the one the resume has instead', async () => {
  const headline = structureFromText(HEADED).basics.label;
  assert.equal(headline, 'Senior Backend Engineer');
  const add = action({
    section: 'title',
    what: 'Add a headline naming the posting title',
    insert_after: '# Alex Rivera',
    replacement: 'Software Engineer, Backend - Node.js & TypeScript',
  });
  const summary = action({ section: 'summary', insert_after: '# Alex Rivera', replacement: 'A summary.' });
  const [title, other] = titleOverHeadline([add, summary], HEADED, headline);
  assert.equal(title!.quote, 'Senior Backend Engineer');
  assert.equal(title!.insert_after, null);
  assert.equal(other, summary, 'only the title action');
  // Through the editor: the title words change, the contact details stay where they were.
  // @ts-expect-error — plain JS with no declaration file.
  const { applyReplacement } = (await import('../web/public/text-edits.mjs')) as {
    applyReplacement: (text: string, quote: string, wording: string) => { text: string };
  };
  assert.equal(
    applyReplacement(HEADED, title!.quote!, title!.replacement!).text.split('\n')[1],
    'Software Engineer, Backend - Node.js & TypeScript · Austin, TX · alex.rivera@example.com · (512) 555-0147',
  );
});

test('a title action stays an addition when the resume has no headline to rewrite', () => {
  const add = action({ section: 'title', insert_after: 'Alex Rivera', replacement: 'Backend Engineer' });
  const placeOnly = 'Alex Rivera\nAustin, TX\n\nSUMMARY\nEngineer.';
  assert.deepEqual(titleOverHeadline([add], placeOnly, structureFromText(placeOnly).basics.label), [add]);
  assert.deepEqual(titleOverHeadline([add], 'Alex Rivera\nalex@example.com', null), [add]);
  // A headline the text does not carry verbatim is not one to quote.
  assert.deepEqual(titleOverHeadline([add], HEADED, 'Staff Engineer'), [add]);
});

test('an edit that asks for nothing is dropped, and the count says how many (#577)', async () => {
  const src = await sources({
    keywords: [keyword({ term: 'React', status: 'cannot_claim' }), keyword({ term: 'Laravel' })],
  });
  const real = action({ quote: 'Designed Laravel payment workflows', replacement: 'Owned Laravel payment workflows.' });
  const out = finishEdits(
    [
      real,
      action({ what: 'Keep refunds-service bullet as is', quote: 'Designed Laravel payment workflows' }),
      action({ quote: 'Led migration of the monolith', replacement: 'Led migration of the monolith' }),
      action({ what: 'Remove React since it cannot be claimed' }),
      // A keep that moves the line is a reorder, and stays.
      action({ what: 'Keep the payments bullet as is but move it to the top' }),
      // Taking out a term the resume does carry is a real edit.
      action({ what: 'Remove Laravel from the summary' }),
      // The floor call's card from #672: it says there is no change, and has nothing to apply.
      action({ section: 'summary', where: 'SUMMARY section', what: 'No further change — JavaScript already implied by TypeScript stack but not named' }),
      action({ what: 'Nothing else to add here' }),
      // Found live (#794): "no wording change needed", why "N/A", counted among the edits.
      action({ section: 'experience', what: 'no wording change needed — already demonstrates Laravel ecosystem and a measurable result', why: 'N/A' }),
      // Advice with wording of its own is an edit, whatever its first words.
      action({ what: 'No change to the facts — reword the bullet', quote: 'Designed Laravel payment workflows', replacement: 'Owned Laravel payment workflows end to end.' }),
    ],
    [
      removal({ what: 'Nothing to remove here — line only contains present/add keywords' }),
      removal({ what: 'no removal — keep Postman/Newman, all listed tools match' }),
      removal({ what: 'No change recommended', why: 'none' }),
      removal({ what: 'Remove React from the skills line' }),
      removal({ what: 'Drop MySQL from the skills line', quote: 'MySQL' }),
      removal({ what: 'No change to the wording, but drop the ZIP code', quote: '02000' }),
    ],
    src,
  );
  assert.deepEqual(
    out.actions.map((a) => a.what),
    ['Reword it.', 'Keep the payments bullet as is but move it to the top', 'Remove Laravel from the summary', 'No change to the facts — reword the bullet'],
  );
  assert.deepEqual(out.removals.map((r) => r.what), ['Drop MySQL from the skills line', 'No change to the wording, but drop the ZIP code']);
  assert.equal(out.dropped, 10);
});

test('a why the candidate reads is in plain words, not the prompt\'s field names (#577)', async () => {
  const src = await sources();
  const why = (text: string) => action({ quote: 'Designed Laravel payment workflows', replacement: 'Owned Laravel payment workflows.', why: text });
  const out = finishEdits(
    [
      why('title graded partial; recruiter scans for the role name first'),
      why('SQL is a must-have keyword marked add; this bullet already has the evidence'),
      why('recent_role graded off per screening block'),
      why('must show must-level keywords present/add up top'),
    ],
    [removal({ what: 'Drop the noise.', quote: 'MySQL', why: 'cannot_claim term, add-status context keyword' })],
    src,
  );
  assert.deepEqual(out.actions.map((a) => a.why), [
    'title only partly matches the posting; recruiter scans for the role name first',
    'SQL is a must-have keyword not written in the resume yet; this bullet already has the evidence',
    "recent role does not match the posting per the posting's screening points",
    'must show must-have keywords the resume can claim up top',
  ]);
  assert.equal(out.removals[0]!.why, 'unsupported term, not yet written context keyword');
});

// The stored title action of the scratch comparison: the whole contact line quoted, "·" written as "-".
const CONTACT = 'Senior Backend Engineer · Austin, TX · alex.rivera@example.com · (512) 555-0147 · github.com/alexrivera';

test('a rewrite of the contact line keeps every email, phone and profile link as written (gotcha 11)', async () => {
  const src = await sources({ resumeText: `# Alex Rivera\n${CONTACT}` });
  const title = (replacement: string) => action({ section: 'title', quote: CONTACT, replacement });
  const [separators, noEmail, newPhone, noLink] = gateActions(
    [
      title('Software Engineer, Backend (Node.js/TypeScript) - Austin, TX - alex.rivera@example.com - (512) 555-0147 - github.com/alexrivera'),
      title('Software Engineer, Backend · Austin, TX · (512) 555-0147 · github.com/alexrivera'),
      title('Software Engineer, Backend · Austin, TX · alex.rivera@example.com · 512-555-0147 · github.com/alexrivera'),
      title('Software Engineer, Backend · Austin, TX · alex.rivera@example.com · (512) 555-0147'),
    ],
    src,
  ).actions;
  // Only the separators changed: the details stand as written.
  assert.match(separators!.replacement ?? '', /alex\.rivera@example\.com - \(512\) 555-0147 - github\.com\/alexrivera$/);
  for (const refused of [noEmail, newPhone, noLink]) {
    assert.equal(refused!.replacement, null);
    assert.match(splitRefusal(refused!).refusal ?? '', /keep the contact details exactly as they are/);
  }
  assert.match(splitRefusal(noEmail!).refusal ?? '', /"alex\.rivera@example\.com"/);
  // A link in a bullet is a project's page, not a contact detail.
  const bullet = action({ quote: 'Shipped the CLI (github.com/alex/tool) to 2k users', replacement: 'Shipped a CLI used by 2k engineers' });
  assert.equal(gateActions([bullet], await sources({ resumeText: bullet.quote! })).blocked, 0);
});

/** The demo resume of the 2026-10-24 live check (#632, #633), the lines the edits touched. */
const DEMO = [
  'Dana Ruiz',
  'Senior Full-Stack Developer',
  '## SUMMARY',
  'Full-stack engineer, six years building TypeScript products end to end.',
  '## SKILLS',
  'TypeScript, Node.js (Fastify, Express), React, PostgreSQL, Prisma, Docker, GitHub Actions, REST, GraphQL, Jest',
  '## EXPERIENCE',
  'Senior Full-Stack Developer - Harborline (remote) | 2022 – present',
  '- Built the dispatch API in Node.js (Fastify) and TypeScript; 1.8M requests/day at p95 under 140 ms',
  '- Designed the PostgreSQL schema and Prisma migrations for invoicing; the monthly run dropped from 35 minutes to 5',
  '- Added GitHub Actions CI with Docker layer caching; build time halved',
  '- Reviewed pull requests for a team of five and ran the weekly architecture hour',
  'Full-Stack Developer - Lantern Rail (Lisbon) | 2019 – 2022',
  '- Built REST and GraphQL APIs in Node.js/Express over PostgreSQL',
  '- Set up structured logging and alerting; median incident resolution fell from 90 to 35 minutes',
  '- Deployed to AWS ECS with RDS Postgres; wrote the runbooks the on-call rota still uses',
].join('\n');

/** The comparison's keywords, as it stored them: the three the resume implies are `add`, with the model's own notes. */
const DEMO_KEYWORDS = [
  keyword({ term: 'TypeScript', primary: true, evidence: 'measured', aliases: ['ts'] }),
  keyword({ term: 'Node.js', primary: true, evidence: 'measured', aliases: ['node', 'nodejs'] }),
  keyword({ term: 'JavaScript', status: 'add', primary: true, aliases: ['js'], note: 'TypeScript is a superset; implied by extensive TS/Node.js work.' }),
  keyword({ term: 'SQL', status: 'add', note: 'PostgreSQL work demonstrates SQL proficiency.' }),
  keyword({ term: 'JSON', status: 'add', note: 'Implicit in REST/GraphQL API work though not named.' }),
  keyword({ term: 'REST', evidence: 'described', aliases: ['restful'] }),
  keyword({ term: 'PostgreSQL', evidence: 'described', aliases: ['postgres'] }),
  keyword({ term: 'Jest', requirement: 'preferred', evidence: 'listed' }),
  keyword({ term: 'on-call', evidence: 'described', aliases: ['on call'] }),
];

test('a true figure told about other work is not applied with one press (#632)', async () => {
  const src = await sources({ resumeText: DEMO, keywords: DEMO_KEYWORDS });
  const summary = action({
    section: 'summary',
    quote: 'Full-stack engineer, six years building TypeScript products end to end.',
    replacement:
      'Backend engineer with six years in TypeScript and Node.js. Designed PostgreSQL schemas that cut a monthly invoicing run from 35 minutes to 5, and ran on-call for production systems serving 1.8M requests/day.',
  });
  const out = gateActions([summary], src);
  assert.equal(out.blocked, 1);
  assert.equal(out.actions[0]!.replacement, null);
  assert.match(out.actions[0]!.why, /not applied — figure "1\.8M requests" is told about "on-call", but the resume gives it to "Built the dispatch API/);
  // The same summary with the figure on its own work goes through.
  const fair = action({
    section: 'summary',
    quote: summary.quote,
    replacement: 'Backend engineer with six years in TypeScript and Node.js; built a dispatch API serving 1.8M requests/day at p95 under 140 ms.',
  });
  assert.equal(gateActions([fair], src).blocked, 0);
});

test('a bullet rewrite whose only news is a term the line implies is refused (#633)', async () => {
  const src = await sources({ resumeText: DEMO, keywords: DEMO_KEYWORDS });
  // The four of the issue, and the stored one that served JSON over the dispatch API.
  const stuffed = [
    ['Built REST and GraphQL APIs in Node.js/Express over PostgreSQL', 'Built REST and GraphQL APIs in Node.js, JavaScript, and Express, serving JSON over a PostgreSQL SQL database'],
    ['Built the dispatch API in Node.js (Fastify) and TypeScript', 'Built the dispatch API in Node.js, TypeScript, and JavaScript with SQL-backed PostgreSQL storage'],
    ['Reviewed pull requests for a team of five', 'Reviewed pull requests exchanging JSON across a team of five'],
    ['Designed the PostgreSQL schema and Prisma migrations for invoicing', 'Designed SQL schema in PostgreSQL and wrote Prisma migrations for invoicing'],
    [
      'Built the dispatch API in Node.js (Fastify) and TypeScript; 1.8M requests/day at p95 under 140 ms',
      'Built the dispatch REST API in Node.js (Fastify) and TypeScript, serving JSON over 1.8M requests/day at p95 under 140 ms',
    ],
    // The live check's, with a word of its own ("latency"): listed beside the names that imply it.
    [
      'Built the dispatch API in Node.js (Fastify) and TypeScript; 1.8M requests/day at p95 under 140 ms',
      'Built the dispatch REST API in Node.js, JavaScript, and TypeScript, exchanging JSON at 1.8M requests/day with p95 latency under 140 ms',
    ],
  ];
  for (const [quote, replacement] of stuffed) {
    const out = gateActions([action({ quote, replacement })], src);
    assert.equal(out.actions[0]!.replacement, null, replacement);
    assert.match(out.actions[0]!.why, /not applied — it (?:only writes|lists) "(?:JavaScript|SQL|JSON)"/, replacement);
  }
});

test('a term written in with words about the work, confirmed, or moved off the skills line stays applicable', async () => {
  const confirmed = keyword({ term: 'Kafka', status: 'add', note: 'user-confirmed: event pipeline at Harborline' });
  const src = await sources({ resumeText: DEMO, keywords: [...DEMO_KEYWORDS, confirmed] });
  const fine = [
    // The work that used the term, in words a person would write.
    action({ quote: 'Built REST and GraphQL APIs in Node.js/Express over PostgreSQL', replacement: 'Built REST and GraphQL APIs in Node.js/Express, hand-writing the SQL reporting queries against PostgreSQL' }),
    // The candidate said so.
    action({ quote: 'Built the dispatch API in Node.js (Fastify) and TypeScript', replacement: 'Built the dispatch API in Node.js (Fastify) and TypeScript on Kafka' }),
    // A term the skills line names and no bullet shows: the floor asks for exactly this.
    action({ quote: 'Added GitHub Actions CI with Docker layer caching', replacement: 'Added GitHub Actions CI running Jest with Docker layer caching' }),
    // The skills line is where an implied term goes.
    action({ section: 'skills', quote: 'TypeScript, Node.js', replacement: 'TypeScript, JavaScript, Node.js' }),
  ];
  const out = gateActions(fine, src);
  assert.equal(out.blocked, 0, out.actions.map((a) => a.why).join('\n'));
  // A capital that opens the sentence is not a name the term is listed beside (a stored rewrite).
  const opening = action({
    quote: 'Designed the PostgreSQL schema and Prisma migrations for invoicing; the monthly run dropped from 35 minutes to 5',
    replacement: 'Wrote SQL schema and queries for the PostgreSQL invoicing database and built Prisma migrations, cutting the monthly billing run from 35 minutes to 5',
  });
  assert.equal(gateActions([opening], src).blocked, 0);
});

test('a term the resume does not show in a sentence goes into one bullet per report (#633)', async () => {
  const src = await sources({ resumeText: DEMO, keywords: DEMO_KEYWORDS });
  const skills = action({ section: 'skills', priority: 'medium', quote: 'PostgreSQL, Prisma', replacement: 'SQL, PostgreSQL, Prisma' });
  const later = action({
    priority: 'medium',
    quote: 'Built REST and GraphQL APIs in Node.js/Express over PostgreSQL',
    replacement: 'Built REST and GraphQL APIs in Node.js/Express, tuning the slow SQL joins in PostgreSQL',
  });
  const first = action({
    priority: 'high',
    quote: 'Designed the PostgreSQL schema and Prisma migrations for invoicing',
    replacement: 'Designed the PostgreSQL schema, the SQL views and the Prisma migrations for invoicing',
  });
  const out = gateActions([skills, later, first], src);
  assert.equal(out.actions[0]!.replacement, 'SQL, PostgreSQL, Prisma', 'the skills line is not a bullet');
  assert.equal(out.actions[2]!.replacement, first.replacement, 'the high-priority bullet keeps the term');
  assert.equal(out.actions[1]!.replacement, null);
  assert.match(out.actions[1]!.why, /not applied — writes "SQL" into one more bullet/);
  assert.equal(out.blocked, 1);

  // A card rewritten on its own is judged against the rest of its report.
  const alone = gateActions([later], src, { alongside: [first] });
  assert.equal(alone.actions[0]!.replacement, null);
  assert.equal(gateActions([later], src).blocked, 0);
});

test("a bullet's figure has to be the resume's own, not the posting's (#766)", async () => {
  const resumeText = [
    'Olena Example — Senior Backend Engineer',
    'Skills: TypeScript, NestJS, PostgreSQL, SQS, Terraform',
    '- Led a team of four engineers; cut deploy time from 40 to 9 minutes.',
    '- Wrote Terraform modules for ECS services used by six teams.',
  ].join('\n');
  const posting = 'Senior Backend Engineer\nMentor two mid-level engineers. Scheduling software for 400 clinics.';
  const src = await sources({ resumeText, posting });
  const mentor = action({
    insert_after: '- Led a team of four engineers; cut deploy time from 40 to 9 minutes.',
    replacement: 'Mentored two mid-level engineers on NestJS and PostgreSQL schema design as part of the four-person ledger team.',
  });
  const own = action({ quote: 'Led a team of four engineers', replacement: 'Led and mentored a team of four engineers' });
  const out = gateActions([mentor, own], src);
  assert.equal(out.actions[0]!.replacement, null);
  assert.match(out.actions[0]!.why, /not applied — figure "two mid-level" is the posting's/);
  assert.equal(out.actions[1]!.replacement, 'Led and mentored a team of four engineers', out.actions[1]!.why);

  // The summary and the title may still speak the posting's words.
  const summary = action({ section: 'summary', quote: 'Senior Backend Engineer', replacement: 'Senior Backend Engineer ready to mentor two mid-level engineers' });
  assert.equal(gateActions([summary], src).blocked, 0);
});

test('a listed term written into a bullet carries a note, so a pack leaves it (#766)', async () => {
  const resumeText = [
    'Olena Example — Senior Backend Engineer',
    'Skills: TypeScript, NestJS, PostgreSQL, SQS, Terraform',
    '- Wrote Terraform modules for ECS services used by six teams.',
  ].join('\n');
  const src = await sources({ resumeText, keywords: [keyword({ term: 'SQS', evidence: 'listed' }), keyword({ term: 'Terraform', evidence: 'described' })] });
  const out = gateActions(
    [action({ quote: 'Wrote Terraform modules for ECS services used by six teams.', replacement: 'Wrote Terraform modules provisioning ECS services and SQS queues used by six teams.' })],
    src,
  );
  assert.equal(out.blocked, 0);
  assert.ok(hasCheckNote(out.actions[0]!), out.actions[0]!.why);
  assert.match(out.actions[0]!.why, /writes "SQS" into this bullet, and the resume only lists it/);
});
