/**
 * InspectLaunch: what a tap would launch, read only. Returns the setup to confirm and the
 * resumable choices from this scope's launches (`inspect → resume | new`, H10 kept).
 */
import { clone, refOf, scopeOf } from './LaunchSources.mjs';

export class InspectLaunch {
  constructor({ sources, repository }) {
    if (!sources || !repository) throw new Error('InspectLaunch dependencies required');
    Object.assign(this, { sources, repository });
  }

  async execute(input) {
    const access = await this.sources.access(input);
    const value = await this.sources.prepare(input, access);
    if (!value.participantContext) return { schema: 'participant-launch-options/v1', consumer: value.consumer ? refOf(value.consumer) : null, ready: true, confirmation: 'none', passthrough: true, choices: [] };
    const receipts = access.access ? await this.sources.receipts(this.repository, scopeOf(access.access)) : [];
    const choices = await this.sources.findChoices(receipts, input.viewer, value.participantContext.participants.map((p) => p.participant_id));
    return { schema: 'participant-launch-options/v1', consumer: refOf(value.consumer), ready: true, setup_hash: value.setupHash, participant_summary: clone(value.participantContext.participants.map(({ key, display }) => ({ key, display }))), consumer_summary: clone(value.prepared.preview), confirmation: value.prepared.confirmation, choices };
  }
}
