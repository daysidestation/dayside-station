/** Identify provider webhooks and coordinate enrichment/coaching side effects. */
export class FitnessWebhookService {
  constructor({ householdId, providerWebhookAdapters = {}, enrichmentService = null, syncHealth = null, logger = console }) {
    this.householdId = householdId;
    this.adapters = providerWebhookAdapters;
    this.syncHealth = syncHealth;
    this.enrichmentService = enrichmentService;
    this.logger = logger;
  }

  adapterCount() { return Object.keys(this.adapters).length; }

  challenge({ query, method = 'GET' }) {
    const request = { method, query };
    for (const adapter of Object.values(this.adapters)) {
      if (adapter.identify?.(request) === 'challenge') {
        const result = adapter.handleChallenge(query);
        return result.ok
          ? { kind: 'accepted', challenge: result.response }
          : {
              kind: 'rejected',
              category: result.reason === 'token-mismatch' ? 'authorization' : 'input',
              reason: result.reason,
            };
      }
    }
    return { kind: 'unrecognized' };
  }

  event({ sender, payload, method = 'POST' }) {
    const request = { method, body: payload };
    for (const [name, adapter] of Object.entries(this.adapters)) {
      if (adapter.identify?.(request) !== 'event') continue;
      const event = adapter.parseEvent(payload);
      if (!event) {
        this.logger.warn?.('fitness.provider.webhook.parse_failed', { provider: name });
        return { kind: 'parse_failed' };
      }
      const accept = () => this.accept(name, adapter, event);
      if (!sender?.verifyWorkload) return accept();
      const fields = [event.ownerId, event.subscriptionId, event.objectType, event.objectId, event.aspectType, event.eventTime];
      if (!sender.dispatchVerified || !fields.every(value => Number.isSafeInteger(value)
          || (typeof value === 'string' && value.length))) return { kind: 'rejected' };
      return sender.dispatchVerified({
        sender, operation: 'fitness.webhook', providerEvent: event,
        target: { type: 'integration', id: name, householdId: this.householdId },
        eventId: JSON.stringify(fields.map(String)),
      }, accept);
    }
    this.logger.warn?.('fitness.provider.webhook.unknown', { bodyKeys: Object.keys(payload || {}) });
    return { kind: 'unknown' };
  }

  accept(name, adapter, event) {
    this.logger.info?.('fitness.provider.webhook.identified', {
      provider: name,
      objectType: event.objectType,
      objectId: event.objectId,
      aspectType: event.aspectType,
    });
    const shouldEnrich = adapter.shouldEnrich?.(event);
    if (!shouldEnrich && adapter.isTitleUpdate?.(event) && this.enrichmentService?.handleTitleUpdate) {
      this.enrichmentService.handleTitleUpdate(event);
    } else if (!shouldEnrich) {
      // Counted, so a class of events nobody handles shows up in the sync
      // health report instead of only in an info log.
      this.syncHealth?.recordDropped?.(`${event.objectType}/${event.aspectType}`);
      this.logger.info?.('fitness.provider.webhook.skip_enrich', {
        provider: name,
        objectId: event.objectId,
        reason: `${event.objectType}/${event.aspectType} not enrichable`,
      });
    } else if (!this.enrichmentService) {
      this.logger.warn?.('fitness.provider.webhook.no_enrichment_service', { provider: name, objectId: event.objectId });
    } else {
      this.enrichmentService.handleEvent(event);
    }
    return { kind: 'accepted' };
  }
}

export default FitnessWebhookService;
