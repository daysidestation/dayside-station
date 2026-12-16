import {it,expect,vi} from 'vitest';
import {createFitnessIdentityRuntime} from './identity-runtime.mjs';
import {YamlUserProfileDatastore} from '../../../../../__backend/src/1_adapters/persistence/yaml/YamlUserProfileDatastore.mjs';

it('asks the injected identity write guard before the installed fingerprint writer writes',async()=>{
 let busy=true;
 const assertIdentityWritable=()=>{if(busy) throw Object.assign(new Error('Busy'),{code:'migration_busy'});};
 const save=vi.fn(),refresh=vi.fn();
 class Store extends YamlUserProfileDatastore {constructor(args){super({...args,load:()=>({}),save});}}
 const runtime=await createFitnessIdentityRuntime({eventBus:{broadcast(){},onClientMessage(){}},YamlUserProfileDatastore:Store,configService:{getUserDir:id=>`/users/${id}`,reloadUserProfile:refresh},assertIdentityWritable});
 await expect(runtime.fingerprintProfileWriter.addFingerprint('person',{id:'fp',finger:'left',enrolled:'now'})).rejects.toMatchObject({code:'migration_busy'});
 expect(save).not.toHaveBeenCalled();expect(refresh).not.toHaveBeenCalled();
 busy=false;
 await runtime.fingerprintProfileWriter.addFingerprint('person',{id:'fp',finger:'left',enrolled:'now'});expect(save).toHaveBeenCalledOnce();expect(refresh).toHaveBeenCalledOnce();
});
