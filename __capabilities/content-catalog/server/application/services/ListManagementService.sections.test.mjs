import { describe, expect, it, vi } from 'vitest';
import { ListManagementService } from './ListManagementService.mjs';
import { ValidationError } from '#apps/common/errors/SemanticErrors.mjs';

const service = () => {
  const listStore = {
    getList: () => ({ sections: [{ title: 'First', items: [{ label: 'a' }] }, { title: 'Second', items: [] }] }),
    saveList: vi.fn(),
  };
  return { listStore, lists: new ListManagementService({ listStore, logger: {} }) };
};
const args = ['watchlists', 'fixture', 'household'];
const item = { label: 'x', input: 'plex:1' };

describe('ListManagementService section index', () => {
  it('refuses anything but a section number, and saves nothing', () => {
    const { lists, listStore } = service();
    for (const index of [NaN, -1, 1.5, 'first', null]) {
      for (const call of [
        () => lists.deleteSection(...args, index),
        () => lists.updateSection(...args, index, { title: 't' }),
        () => lists.addItem(...args, item, index),
        () => lists.updateItem(...args, 0, {}, index),
        () => lists.deleteItem(...args, 0, index),
        () => lists.replaceContents(...args, [], index),
        () => lists.splitSection(...args, index, 0, 't'),
        () => lists.moveItem(...args, { section: index, index: 0 }, { section: 0, index: 0 }),
        () => lists.swapItems(...args, { section: index, index: 0 }, { section: 0, index: 0 }),
      ]) expect(call).toThrow(ValidationError);
    }
    expect(listStore.saveList).not.toHaveBeenCalled();
  });

  it('adds to the next section but not beyond it', () => {
    const { lists } = service();
    expect(lists.addItem(...args, item, 2).ok).toBe(true);
    expect(() => lists.addItem(...args, item, 7)).toThrow(/Section/);
  });
});
