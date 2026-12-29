import { describe, expect, it } from 'vitest';
import { adapterClasses, adapterGaps } from '../_lib/portContract.mjs';

class InMemoryShelf { read() { return 1; } }
class FileShelf { read() { return 1; } }
class NetShelf { read() { return 1; } }

const contract = {
  reads: async (make) => { if ((await make({ books: [] })).read() !== 1) throw new Error('wrong'); },
};
const gapsOf = async (adapters) => adapterGaps(await adapterClasses(contract, adapters));

describe('port contract adapters (SD06.1)', () => {
  it('two labels for one adapter do not prove a port', async () => {
    expect((await gapsOf({ first: () => new InMemoryShelf(), second: () => new InMemoryShelf() })).join())
      .toMatch(/two different adapters/);
  });

  it('a stored and an in-memory adapter do', async () => {
    expect(await gapsOf({ files: () => new FileShelf(), memory: async () => new InMemoryShelf() })).toEqual([]);
  });

  it('two stored adapters still need one in memory', async () => {
    expect((await gapsOf({ files: () => new FileShelf(), net: () => new NetShelf() })).join()).toMatch(/in-memory/);
  });

  it('one label may not hide two adapters', async () => {
    let turn = 0;
    const twoRules = { ...contract, again: contract.reads };
    await expect(adapterClasses(twoRules, { mixed: () => (turn++ ? new FileShelf() : new InMemoryShelf()) }))
      .rejects.toThrow(/one label must build one adapter class/);
  });
});
