import { onMessagePublished } from 'firebase-functions/pubsub';
import { logger } from 'firebase-functions';
import { getRemoteConfig, type RemoteConfigTemplate } from 'firebase-admin/remote-config';
import { REGION } from './common.js';

export const BUDGET_TOPIC = 'budget-alerts';
export const KILL_SWITCH = 'cloud_enabled';

/** The slice of the Remote Config Admin API the budget guard needs. */
export interface RemoteConfigPort {
  getTemplate(): Promise<RemoteConfigTemplate>;
  publishTemplate(template: RemoteConfigTemplate): Promise<RemoteConfigTemplate>;
}

/**
 * True when a Cloud Billing budget notification says spend has reached the budget.
 * Anything that is not a well-formed notification is ignored (false).
 */
export function shouldDegrade(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return false;
  const { costAmount, budgetAmount } = payload as Record<string, unknown>;
  if (typeof costAmount !== 'number' || typeof budgetAmount !== 'number') return false;
  if (!Number.isFinite(costAmount) || !Number.isFinite(budgetAmount) || budgetAmount <= 0) return false;
  return costAmount >= budgetAmount;
}

/**
 * Degrade, never hard stop: over budget, the cloud features are switched off through Remote
 * Config (`cloud_enabled = "false"`); on-device and rules-only checks keep working.
 */
export async function applyBudgetAlert(payload: unknown, rc: RemoteConfigPort): Promise<'unchanged' | 'degraded' | 'already-degraded'> {
  if (!shouldDegrade(payload)) return 'unchanged';
  const template = await rc.getTemplate();
  const current = template.parameters[KILL_SWITCH];
  const currentValue = current?.defaultValue && 'value' in current.defaultValue ? current.defaultValue.value : undefined;
  if (currentValue === 'false') return 'already-degraded';
  template.parameters[KILL_SWITCH] = current
    ? { ...current, defaultValue: { value: 'false' } }
    : {
        defaultValue: { value: 'false' },
        valueType: 'BOOLEAN',
        description: 'Cloud AI features on/off. Set to false by the budget guard when spend reaches the budget.',
      };
  await rc.publishTemplate(template);
  return 'degraded';
}

export const budgetGuard = onMessagePublished({ topic: BUDGET_TOPIC, region: REGION }, async (event) => {
  let payload: unknown;
  try {
    payload = event.data.message.json;
  } catch {
    logger.warn('budgetGuard: message is not JSON');
    return;
  }
  const result = await applyBudgetAlert(payload, getRemoteConfig());
  const { costAmount, budgetAmount } = (payload ?? {}) as Record<string, unknown>;
  logger.info('budgetGuard', { result, costAmount, budgetAmount });
});
