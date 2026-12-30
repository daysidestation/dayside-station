// Only operation metadata belongs in rehearsal evidence. Never copy the
// household, caller lists, examples, credentials or permission grants.
export function publishedHttp(document) {
  if (!document) return [];
  const rows = [];
  for (const [path, item] of Object.entries(document.paths)) {
    const { additionalOperations, ...standard } = item;
    for (const [method, entry] of Object.entries({ ...standard, ...additionalOperations })) {
      const iam = entry['x-dayside-iam'];
      if (!entry.operationId || !iam?.variants) throw new Error('Incomplete OpenAPI operation');
      for (const [variant, { access, action, selector }] of Object.entries(iam.variants)) {
        rows.push({ operationId: entry.operationId, registeredOperationId: iam.registeredOperationId,
          method: method === 'x-dayside-any-method' ? '*' : method.toUpperCase(), path, variant, access, action, selector });
      }
    }
  }
  return rows;
}

export function adminOperations(model) {
  const rows = [];
  let total;
  do {
    const page = model.operations({ offset: rows.length, limit: 500 });
    total = page.total;
    if (!page.items.length && rows.length < total) throw new Error('Incomplete Admin operation list');
    for (const { id, operation, channel, access, action, unchecked } of page.items) {
      rows.push({ id, operation, channel, access, action, unchecked });
    }
  } while (rows.length < total);
  return { rows, surveyed: model.summary().unchecked.routes !== null };
}

// The permission catalog indexes primary operations independently of the
// dispatch registry. Secondary permission references are not new operations.
// Public and refused views have no permission, only a dispatch lookup.
export function publishedNonHttp(catalog) {
  const rows = [];
  for (const { id, operations } of catalog.permissions()) {
    for (const { operationId, surfaceId, channel, operation, variant, conditional } of operations) {
      if (channel === 'http' || conditional) continue;
      rows.push({ operationId, surfaceId, channel, operation, variant, action: id, access: 'protected', source: 'permissions' });
    }
  }
  for (const entry of catalog.inventory().contracts ?? []) {
    if (entry.channel === 'http' || entry.access === 'protected') continue;
    const rule = catalog.contractOperation(entry);
    if (!rule) continue;
    const { operationId, surfaceId, channel, operation, variant, action, access } = rule;
    rows.push({ operationId, surfaceId, channel, operation, variant, action, access, source: 'contractOperation' });
  }
  return rows;
}
