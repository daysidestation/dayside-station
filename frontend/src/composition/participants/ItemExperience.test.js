import {describe, expect, it, vi} from 'vitest';
import {createItemExperienceRegistry, itemExperienceProps, launchPayloadOf, returnTargetIn} from './ItemExperience.js';

const ready = (overrides = {}) => ({
  schema: 'participant-launch-result/v1', kind: 'ready', launch_id: 'launch-1', snapshot_hash: 'h',
  consumer: {id: 'item-type-a', version: 1},
  participant_context: {schema: 'participant-context/v1', context_id: 'pc_x', scope: {provider: 'source-a', id: 'scope', revision: 1}, participants: [
    {key: 'k1', participant_id: 'parent-1', identity: {kind: 'user', id: 'parent-1'}, display: {name: 'Parent 1', avatar: null}},
    {key: 'k2', participant_id: 'guest:guest-1', identity: {kind: 'guest', id: 'guest-1'}, display: {name: 'Guest 1', avatar: null}},
  ]},
  runtime_ref: {provider: 'runtime-a', id: 'run-1'},
  output: {schema: 'item-type-a-result/v1', data: {}},
  return_to: {kind: 'content', content_id: 'list:series-a', item_uid: 'row-a'},
  ...overrides,
});

describe('ItemExperience (browser half of the item-type contract)', () => {
  it('looks an experience up by item-type id', () => {
    const mount = () => null;
    const registry = createItemExperienceRegistry([{itemType: 'item-type-a', mount}]);
    expect(registry.resolve('item-type-a')).toBe(mount);
    expect(registry.resolve('item-type-b')).toBeNull();
    expect(registry.supports('item-type-a')).toBe(true);
    expect(() => createItemExperienceRegistry([{itemType: 'item-type-a', mount}, {itemType: 'item-type-a', mount}])).toThrow();
    expect(() => createItemExperienceRegistry([{itemType: '', mount}])).toThrow();
  });

  it('the payload carries people as refs with their display, and the return ref', () => {
    expect(launchPayloadOf(ready())).toEqual({
      source: null,
      participants: [
        {ref: 'user:parent-1', display: {name: 'Parent 1', avatar: null}},
        {ref: 'guest:guest-1', display: {name: 'Guest 1', avatar: null}},
      ],
      parameters: null,
      returnTo: {kind: 'content', content_id: 'list:series-a', item_uid: 'row-a'},
    });
  });

  it('mount props are payload, runtime ref, onComplete and onExit, and nothing from the output', () => {
    const complete = vi.fn(() => Promise.resolve());
    const onExit = vi.fn();
    const props = itemExperienceProps(ready(), {onExit, complete});
    expect(Object.keys(props).sort()).toEqual(['onComplete', 'onExit', 'payload', 'runtimeRef']);
    expect(props.runtimeRef).toEqual({provider: 'runtime-a', id: 'run-1'});
    props.onComplete({winner: 'parent-1'});
    expect(complete).toHaveBeenCalledWith('launch-1', {winner: 'parent-1'});
    props.onComplete({winner: 'parent-1'});
    expect(complete).toHaveBeenCalledTimes(1);
    props.onExit();
    expect(onExit).toHaveBeenCalled();
  });

  it('a completion that fails to send never throws into the experience', async () => {
    const complete = vi.fn(() => Promise.reject(new Error('offline')));
    const props = itemExperienceProps(ready(), {onExit: () => {}, complete});
    expect(() => props.onComplete({})).not.toThrow();
    await Promise.resolve();
  });

  it('refuses a result that is not ready or has no runtime', () => {
    expect(() => itemExperienceProps(ready({kind: 'passthrough'}), {onExit() {}})).toThrow();
    expect(() => itemExperienceProps(ready({runtime_ref: undefined}), {onExit() {}})).toThrow();
    expect(() => itemExperienceProps(ready({launch_id: ''}), {onExit() {}})).toThrow();
  });

  it('a host surface falls back to the occurrence when returnTo no longer resolves', () => {
    const target = {kind: 'content', content_id: 'list:series-a', item_uid: 'once-gone'};
    expect(returnTargetIn(target, [{uid: 'row-a'}, {uid: 'row-b'}])).toEqual({kind: 'content', content_id: 'list:series-a'});
    expect(returnTargetIn({...target, item_uid: 'row-b'}, [{uid: 'row-a'}, {uid: 'row-b'}])).toEqual({...target, item_uid: 'row-b'});
    expect(returnTargetIn({kind: 'content', content_id: 'list:series-a'}, [])).toEqual({kind: 'content', content_id: 'list:series-a'});
    expect(returnTargetIn(null, [])).toBeNull();
  });
});
