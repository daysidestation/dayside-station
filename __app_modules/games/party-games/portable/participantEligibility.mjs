import { activityPartyRuleModule } from '../../../../__capabilities/gaming/portable/rulesets/activity-party/index.mjs';

/**
 * Whether the participant consumer can launch a definition: a participant launch fills
 * one presentation mode per person, so the experience must declare
 * `per_participant_presentation`; and it builds the challenge order of the activity
 * ruleset for a casual game, so the definition must be a casual game of that ruleset
 * (its rule module, not a spelled name).
 * Decided by the manifest's capabilities, never by the experience's name.
 */
export function isParticipantLaunchable({ definition, capabilities }) {
  return Boolean(capabilities?.per_participant_presentation)
    && definition?.rule_module?.id === activityPartyRuleModule.id
    && definition.competition === false;
}
