import { expect, it, vi } from 'vitest';
import { videoStill } from './VideoStill.mjs';

it('answers one small picture, every connection through the proxy, and nothing when it cannot', async () => {
  const exec = vi.fn(async () => ({ stdout: Buffer.from('jpg') }));
  expect(await videoStill('https://a.example/v.m3u8', { proxy: 'http://127.0.0.1:9', exec })).toBe('data:image/jpeg;base64,anBn');
  const [program, args, options] = exec.mock.calls[0];
  expect(program).toBe('ffmpeg');
  expect(options.env).toEqual({ PATH: process.env.PATH, http_proxy: 'http://127.0.0.1:9' });
  expect(args[args.indexOf('-protocol_whitelist') + 1].split(',')).not.toContain('file');
  expect(await videoStill('file:///etc/passwd', { proxy: 'x', exec })).toBeNull();
  expect(exec).toHaveBeenCalledOnce();
  expect(await videoStill('https://a.example/v', { proxy: 'x', exec: async () => { throw new Error('killed'); } })).toBeNull();
  expect(await videoStill('https://a.example/v', { proxy: 'x', exec: async () => ({ stdout: Buffer.alloc(0) }) })).toBeNull();
});
