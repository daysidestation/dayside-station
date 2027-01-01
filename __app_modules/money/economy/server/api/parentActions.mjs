/** The household switches, plus any a rule in the config asks about. */
function switchNames(config, names = new Set(['spending_paused', 'travel', 'illness'])) {
  for (const [key, value] of Object.entries(config ?? {})) {
    if (key === 'switch' && typeof value === 'string') names.add(value);
    else if (value && typeof value === 'object') switchNames(value, names);
  }
  return names;
}

const refusal = (code, message) => Object.assign(new Error(message), { code });

export function startCashIn({ intents, ledgerStore, parent }, { person, usd } = {}) {
  if (typeof person !== 'string' || !person.trim()) throw refusal('BAD_REQUEST', 'person is required');
  const amount = typeof usd === 'string' ? Number(usd) : usd;
  if (!Number.isFinite(amount) || amount <= 0) throw refusal('BAD_AMOUNT', 'usd must be positive');
  // Only the journal wallet receives the coins. Check the boot store, even if a switch is pending.
  if (ledgerStore?.() !== 'journal') throw refusal('PRECONDITION', "cash-in needs the ledger on the journal; until the ledger switch the children's coins are in the per-user ledgers");
  return intents.create({ owner: person, action: 'cash-in', details: { usd: amount }, createdByParent: parent });
}

export async function updateSwitches({ ledger, parent, logger }, switches) {
  const known = switchNames(ledger.config().config);
  if (!Object.keys(switches).length || Object.entries(switches).some(([name, value]) => !known.has(name) || typeof value !== 'boolean')) {
    throw refusal('BAD_REQUEST', `Switches are ${[...known].join(', ')}, each true or false.`);
  }
  const next = await ledger.store.updateState('switches', (state) => ({
    ...state, ...switches, _by: parent, _at: new Date(ledger.now()).toISOString(),
  }));
  logger.info?.('economy.switches.changed', { by: parent, switches });
  return next;
}
