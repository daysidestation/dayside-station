// @vitest-environment node
import { configureLocalOperator } from '#composition/access/localOperatorListener.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { requireRecentProof } from '../../../../__capabilities/iam/server/public.mjs';
import { LocalOperatorAuthority } from '#apps/auth/LocalOperatorAuthority.mjs';

describe('Protect administration and recovery', () => {
  it('requires current MFA and five-minute proof for sensitive operations', () => {
    const actor = { authMethod:'password-totp', proofAt:10 };
    for (const action of ['roles.assign','support.open','data.export','grant.create']) {
      expect(requireRecentProof(actor, action, 300010)).toBe('allow');
      expect(requireRecentProof(actor, action, 300011)).toBe('challenge');
      expect(requireRecentProof(actor, action, 9)).toBe('challenge');
    }
    expect(requireRecentProof({ authMethod:'password' }, 'admin.open', 10)).toBe('challenge');
  });

  it('consumes independent offline proof across restarts and limits repair to ten minutes', async () => {
    let now = 10, row, valid = true, revoked = false;
    const alerts = [];
    const target = { householdId:'home', personId:'adult' };
    const start = () => new LocalOperatorAuthority({
      clock:()=>now, verifyOperator:key=>key === 'local' && { keyVersion:1 }, rotateOperator:()=>{},
      verifyRecovery:key=>valid && key === 'offline', consumeRecovery:()=>{valid = false;},
      notifyRecovery:event=>alerts.push(event), revokeAccount:()=>{ revoked = true; },
      store:{ read:()=>row, write:(_h,_p,value)=>{row=value;} },
      secrets:{ issue:()=> 'repair', digest:()=> 'digest', verify:value=>value === 'repair' },
      findRecoveryOwner:()=>({ ageClass:'adult', accountId:'a', revision:1, credentialRevision:1 }),
    });
    await expect(start().recoverOwner(target,'local')).rejects.toThrow();
    const repair = await start().recoverOwner(target,'local','offline');
    expect([valid,repair.canReadRecords,alerts.length,revoked]).toEqual([false,false,1,true]);
    expect(repair.expiresAt).toBe(600010);
    await expect(start().recoverOwner(target,'local','offline')).rejects.toThrow();
    now = repair.expiresAt;
    await expect(start().consumeBootstrap(repair,()=>true)).rejects.toThrow();
  });
});

it('rotates both independent private keys on disk and throttles invalid proofs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dayside-recovery-'));
  try {
    const env = { DAYSIDE_LOCAL_OPERATOR_ENABLED:'1', DAYSIDE_OPERATOR_URL:'http://127.0.0.1:12345',
      DAYSIDE_OPERATOR_KEY_FILE:join(dir,'operator'), DAYSIDE_RECOVERY_KEY_FILE:join(dir,'offline') };
    const key = () => 'v1_' + randomBytes(32).toString('base64url');
    const local = key(), offline = key();
    writeFileSync(env.DAYSIDE_OPERATOR_KEY_FILE,local,{mode:0o600});
    writeFileSync(env.DAYSIDE_RECOVERY_KEY_FILE,offline,{mode:0o600});
    const alerts = [];
    let now = 0;
    const restart = () => new LocalOperatorAuthority({
      ...configureLocalOperator({ env, syncedRoots:[], uid:process.getuid(), logger:{ warn:message=>alerts.push(message) } }).enrollment,
      clock:()=>now, inspect:()=>true, findFactorRecoveryAccount:()=> 'adult', recoverAccountFactors:()=>({ claim:'repair' }),
    });
    const target = { householdId:'home', personId:'adult' };
    const authority = restart();
    for (let i=0;i<5;i++) await expect(authority.recoverFactor(target,local,key())).rejects.toThrow();
    await expect(authority.recoverFactor(target,local,offline)).rejects.toThrow();
    now = 60000;
    await expect(authority.recoverFactor(target,local,offline)).resolves.toEqual({ claim:'repair' });
    await expect(restart().preflight(local)).rejects.toThrow();
    expect(restart().verifyRecovery(offline)).toBeNull();
    expect(alerts).toEqual(['access.operator.emergency_recovery']);
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});
