import { billingFacts, getAiEngineEnv, probeAiProviders } from '../ai-runtime';
import { resolveAiEngine, type AiProviderId } from '../ai-engine';
import { recentPackSpends, typicalCost } from '../ai-ledger';
import { billingHint, costHintText, formatUsd, packCostHint } from '../ai-spend';
import { taskOf } from '../ai-tasks';
import { billingOf, type AiBilling, type AiFeature } from '../ai-usage';
import { t } from '../i18n/t';
import { getAiKeys, getSettings } from '../settings';

/**
 * The sentence under a button that spends AI (ADR 0055): the middle of the
 * recent calls for this feature when there are any, else what kind of money
 * the engine that answers this task first spends. The wizard is where the second case
 * lives — a fresh install has nothing on record.
 */
export async function spendHint(feature: AiFeature): Promise<string> {
  return costHintText(await typicalCost(feature)) ?? kindHint(feature);
}

/**
 * The sentence under Prepare the pack (#487): what a pack prepared to the end
 * has cost here, read off the calls the ledger files under each pack; before
 * three such packs are on record, the kind of money the analysis spends.
 */
export async function packSpendHint(): Promise<string> {
  return packCostHint(await recentPackSpends()) ?? kindHint('resume-match');
}

/**
 * The engine that answers this feature's task first: the first of its chain
 * the probe finds available — the AI tab's own reading, so the two never
 * disagree — and whose money it spends. Null while no engine is: the chain
 * names its last resort even when nothing is set up (#559), and a sentence
 * about an engine under a button none can answer told a new user an AI was
 * connected.
 */
export async function answeringEngine(feature: AiFeature): Promise<{ id: AiProviderId; billing: AiBilling } | null> {
  const [settings, keys] = await Promise.all([getSettings(), getAiKeys()]);
  const chain = resolveAiEngine(settings.aiEngine, getAiEngineEnv(keys, settings.openAiBaseUrl)).chainFor(taskOf(feature));
  if (chain.length === 0) return null;
  const statuses = await probeAiProviders(keys);
  const first = chain.find((id) => statuses[id].ok);
  return first ? { id: first, billing: billingOf(first, billingFacts(keys, settings.openAiBaseUrl)) } : null;
}

/** What kind of money this feature's task spends, with no figure; nothing while no engine is available. */
async function kindHint(feature: AiFeature): Promise<string> {
  const engine = await answeringEngine(feature);
  return engine ? billingHint(engine.billing) : '';
}

/**
 * The line under an engine trial's button (#412): free on a local model; else
 * the middle of the recent scoring calls on that engine and model, times the
 * postings a press reads — or, with none on record, the kind of money alone.
 */
export async function trialCostHint(engine: AiProviderId, model: string, billing: AiBilling, postings: number): Promise<string> {
  if (billing === 'local') return t('cost.local');
  const on = { engine, model };
  const typical = (await typicalCost('classifier', on)) ?? (await typicalCost('engine-trial', on));
  if (!typical || typical.billing !== billing) return billingHint(billing);
  return t(billing === 'plan' ? 'trial.cost.plan' : 'trial.cost.billed', { money: formatUsd(typical.micro * postings), n: postings });
}
