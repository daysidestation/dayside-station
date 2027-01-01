import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { YamlConversationStore } from "../../../__capabilities/agent-runtime/server/adapters/YamlConversationStore.mjs";

describe('YamlConversationStore', () => {
  let tmpDir, store;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-store-'));
    store = new YamlConversationStore({ basePath: tmpDir });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns empty array for unknown conversation', async () => {
    const msgs = await store.getConversation('agent1', 'conv1');
    expect(msgs).toEqual([]);
  });

  it('saves and retrieves messages', async () => {
    await store.saveMessage('agent1', 'conv1', { role: 'user', content: 'hello' });
    await store.saveMessage('agent1', 'conv1', { role: 'assistant', content: 'hi' });
    const msgs = await store.getConversation('agent1', 'conv1');
    expect(msgs).toHaveLength(2);
    expect(msgs[0].role).toBe('user');
    expect(msgs[1].role).toBe('assistant');
  });

  it('keeps older messages and their extra fields across simultaneous appends', async () => {
    const dir = path.join(tmpDir, 'agent1', 'conversations');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'conv1.yaml'), '- { role: user, content: first, extra: { retained: true } }');
    expect(await store.listConversations('agent1')).toEqual(['conv1']);
    await Promise.all(['second', 'third'].map(content => store.saveMessage('agent1', 'conv1', {
      role: 'assistant', content, timestamp: '2026-12-08T02:00:00Z',
    })));
    expect(fs.readdirSync(dir)).toEqual(['conv1.yaml']);
    expect(await store.getConversation('agent1', 'conv1')).toEqual([
      { role: 'user', content: 'first', extra: { retained: true } },
      { role: 'assistant', content: 'second', timestamp: '2026-12-08T02:00:00Z' },
      { role: 'assistant', content: 'third', timestamp: '2026-12-08T02:00:00Z' },
    ]);
    await store.clearConversation('agent1', 'conv1');
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('appends each simultaneous message to a new conversation exactly once', async () => {
    await Promise.all(['a', 'b', 'c'].map(content => store.saveMessage('agent1', 'conv1', { role: 'user', content })));
    expect((await store.getConversation('agent1', 'conv1')).map(row => row.content)).toEqual(['a', 'b', 'c']);
  });

  it('keeps damaged conversation bytes when the display falls back to an empty history', async () => {
    const dir = path.join(tmpDir, 'agent1', 'conversations');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'conv1.yml');
    for (const damaged of ['', 'null', 'private: [unfinished', 'messages: [older]']) {
      fs.writeFileSync(file, damaged);
      expect(await store.getConversation('agent1', 'conv1')).toEqual([]);
      await expect(store.saveMessage('agent1', 'conv1', { role: 'user', content: 'second' })).rejects.toThrow();
      await expect(store.clearConversation('agent1', 'conv1')).rejects.toThrow();
      expect(fs.readFileSync(file, 'utf8')).toBe(damaged);
    }
  });

  it.each(['.yml', '.yaml'])('displays a linked conversation but refuses to clear or replace its %s link', async suffix => {
    const dir = path.join(tmpDir, 'agent1', 'conversations');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'conv1' + suffix);
    const original = '- { role: user, content: first }';
    fs.writeFileSync(file + '.data', original);
    fs.symlinkSync(file + '.data', file);
    expect(await store.getConversation('agent1', 'conv1')).toEqual([{ role: 'user', content: 'first' }]);
    await expect(store.clearConversation('agent1', 'conv1')).rejects.toMatchObject({ code: 'YAML_LINK' });
    await expect(store.saveMessage('agent1', 'conv1', { content: 'next' })).rejects.toMatchObject({ code: 'YAML_LINK' });
    expect(fs.readlinkSync(file)).toBe(file + '.data');
    expect(fs.readFileSync(file + '.data', 'utf8')).toBe(original);
  });

  it('refuses uncertain conversation files and surfaces failed deletion', async () => {
    const dir = path.join(tmpDir, 'agent1', 'conversations');
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, 'conv1');
    const append = () => store.saveMessage('agent1', 'conv1', { role: 'user', content: 'second' });
    fs.writeFileSync(base + '.yml', '[]');
    fs.writeFileSync(base + '.yaml', '[]');
    await expect(append()).rejects.toThrow();
    await expect(store.clearConversation('agent1', 'conv1')).rejects.toThrow();
    fs.unlinkSync(base + '.yaml');
    fs.symlinkSync('missing', base + '.yaml');
    await expect(append()).rejects.toMatchObject({ code: 'YAML_DANGLING_LINK' });
    fs.unlinkSync(base + '.yaml');
    const denied = () => { throw Object.assign(new Error('read only'), { code: 'EACCES' }); };
    const read = vi.spyOn(fs, 'readFileSync').mockImplementationOnce(denied);
    try { await expect(append()).rejects.toMatchObject({ code: 'EACCES' }); }
    finally { read.mockRestore(); }
    const unlink = vi.spyOn(fs, 'unlinkSync').mockImplementationOnce(denied);
    try { await expect(store.clearConversation('agent1', 'conv1')).rejects.toMatchObject({ code: 'EACCES' }); }
    finally { unlink.mockRestore(); }
    expect(fs.readFileSync(base + '.yml', 'utf8')).toBe('[]');
  });

  it('clears conversation', async () => {
    await store.saveMessage('agent1', 'conv1', { role: 'user', content: 'hello' });
    await store.clearConversation('agent1', 'conv1');
    const msgs = await store.getConversation('agent1', 'conv1');
    expect(msgs).toEqual([]);
  });

  it('lists conversations for an agent', async () => {
    await store.saveMessage('agent1', 'conv1', { role: 'user', content: 'a' });
    await store.saveMessage('agent1', 'conv2', { role: 'user', content: 'b' });
    const list = await store.listConversations('agent1');
    expect(list).toHaveLength(2);
  });

  it('keeps conversations isolated between agents', async () => {
    await store.saveMessage('agent1', 'conv1', { role: 'user', content: 'a' });
    await store.saveMessage('agent2', 'conv1', { role: 'user', content: 'b' });
    const msgs1 = await store.getConversation('agent1', 'conv1');
    const msgs2 = await store.getConversation('agent2', 'conv1');
    expect(msgs1).toHaveLength(1);
    expect(msgs2).toHaveLength(1);
    expect(msgs1[0].content).toBe('a');
    expect(msgs2[0].content).toBe('b');
  });
});
