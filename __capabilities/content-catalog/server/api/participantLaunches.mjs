import express from 'express';
import {bodyFields,handler,httpError,installed,screenOrUserViewerFor} from '#api/utils/participantHttp.mjs';

// A launch id as any launch store mints one: a short opaque token.
const LAUNCH_ID=/^[A-Za-z0-9_:.-]{1,128}$/;

export function createParticipantLaunchesRouter({householdId,service,logger}={}) {
  const router=express.Router();
  router.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
  const routes={inspect:['ref','target','action'],begin:['ref','target','action','requestId','expectedSetupHash','intent'],resume:['ref','target','action','launchId'],describe:['target','action']};
  for (const [name,fields] of Object.entries(routes)) router.post(`/${name}`,handler(logger,async(req,res)=>{
    const viewer=screenOrUserViewerFor(req,householdId);
    const body=bodyFields(req.body,fields);
    const result=await installed(service)[name]({...body,viewer});
    if (name==='begin' || name==='resume') logger?.info?.('participant.launch.http',{operation:name,kind:result.kind});
    res.json(result);
  },{hideForbidden:true}));
  // A host surface reports a launch's end here (the item experience's onComplete):
  // CompleteLaunch(launchId, result). The result body is the item type's and is never logged.
  // An unknown launch (one begun before a redeploy) is accepted, not refused.
  router.post('/complete',handler(logger,async(req,res)=>{
    screenOrUserViewerFor(req,householdId);
    const body=bodyFields(req.body,['launch_id','result']);
    if (typeof body.launch_id!=='string' || !LAUNCH_ID.test(body.launch_id)) {
      if (typeof body.launch_id==='string' && body.launch_id) logger?.warn?.('participant.launch.complete_rejected',{launchId:body.launch_id.slice(0,32),length:body.launch_id.length});
      throw httpError('invalid_request','Launch id required',[{field:'launch_id',message:'Launch id required'}]);
    }
    logger?.info?.('participant.launch.complete_received',{launchId:body.launch_id});
    const outcome=typeof service?.complete==='function' ? await service.complete({launchId:body.launch_id,result:body.result ?? null}) : null;
    res.status(202).json({accepted:true,...(outcome ? {completed:outcome.completed===true} : {})});
  },{hideForbidden:true}));
  return router;
}
