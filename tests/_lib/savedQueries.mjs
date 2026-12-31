import { createQueryReaders } from '../../__capabilities/content-catalog/server/composition/installation.mjs';

const SAYS_NOTHING = { debug() {}, info() {}, warn() {}, error() {} };

/** The source of saved queries as the station builds it, over invented parts: what a test leaves out answers nothing. */
export function queryAdapter({ savedQueryService, registry = {}, random, now, logger = SAYS_NOTHING, timeZone = () => undefined, ...reading }) {
  const sources = { get: () => null, resolve: () => null, ...registry };
  return createQueryReaders({
    registry: sources, savedQueryService, random, now, logger,
    queryReading: { savedQueryService, registry: sources, timeZone, ...reading },
  }).adapter;
}
