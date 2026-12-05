'use client';

import { useSyncExternalStore } from 'react';
import { ruleHarmonizer, type RuleHarmonizeJobState } from '@/lib/editor/rule-harmonizer';

/** Subscribe to the singleton rule-harmonizer background job state. */
// Stabile Subscribe-Referenz (module-level) — useSyncExternalStore re-
// abonniert bei Identitätswechsel der Funktion.
const subscribeRuleHarmonizer = ruleHarmonizer.subscribe.bind(ruleHarmonizer);

export function useRuleHarmonizerState(): RuleHarmonizeJobState {
  // useSyncExternalStore statt subscribe-Effect + „Sync nach Re-Mount"-
  // setState: jenes synchrones setState im Effect-Body war ein
  // react-hooks/set-state-in-effect-Verstoß — und genau der Anwendungsfall,
  // für den useSyncExternalStore gedacht ist (getState liefert eine stabile
  // Objektreferenz, der Harmonizer ruft listeners bei jeder Änderung).
  return useSyncExternalStore(
    subscribeRuleHarmonizer,
    () => ruleHarmonizer.getState(),
  );
}
