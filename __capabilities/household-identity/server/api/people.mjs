import express from 'express';
import {bodyFields,handler,httpError,installed,precondition,viewerFor} from '#api/utils/participantHttp.mjs';

const PURGE_STATUS={not_archived:409,referenced:409};

/** `references` answers where a person is still named; composition injects it from the apps that name people. */
export function createPeopleRouter({householdId,directory,logger,references=null}={}) {
  const router=express.Router();
  router.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
  const route=(host,fn)=>handler(logger,async(req,res)=>{viewerFor(req,householdId,host);await fn(req,res,installed(directory));});
  const revision=req=>{const value=precondition(req);if (!/^"(?:0|[1-9]\d*)"$/.test(value)) throw httpError('invalid_request','Invalid revision',[{field:'If-Match',message:'Revision ETag required'}]);const number=Number(value.slice(1,-1));if (!Number.isSafeInteger(number)) throw httpError('invalid_request','Invalid revision',[{field:'If-Match',message:'Revision ETag required'}]);return number;};
  router.get('/',route(true,async(req,res,service)=>{
    const entries=await service.list({householdId,query:req.query.q ?? '',includeArchived:req.query.includeArchived==='true'});
    res.set('ETag',`"${await service.revision({householdId})}"`).json({people:entries});
  }));
  const identity=(result,id)=>{const guest=result.guests.find(entry=>entry.id===id);return {person:{kind:'guest',id:guest.id},display:{name:guest.name,avatar:guest.avatar ?? null},active:guest.active};};
  router.post('/guests',route(true,async(req,res,service)=>{
    const expectedRevision=revision(req);const input=bodyFields(req.body,['id','name','avatar']);
    // Without an id the directory mints one from the name, and a replay of an
    // existing same-named guest answers 200 with it, even at a stale If-Match.
    const result=await service.createGuest({householdId,input,expectedRevision});const id=result.id ?? input.id;const entry=identity(result,id);
    const created=result.created!==false;
    logger?.info?.(created?'people.guest.created':'people.guest.replayed',{guestId:id});res.set('ETag',`"${result.revision}"`).status(created?201:200).json(entry);
  }));
  router.put('/guests/:id',route(true,async(req,res,service)=>{
    const expectedRevision=revision(req);const input=bodyFields(req.body,['name','avatar']);const result=await service.updateGuest({householdId,id:req.params.id,input,expectedRevision});const entry=identity(result,req.params.id);
    logger?.info?.('people.guest.saved',{guestId:req.params.id});res.set('ETag',`"${result.revision}"`).json(entry);
  }));
  router.post('/guests/:id/archive',route(true,async(req,res,service)=>{
    const expectedRevision=revision(req);bodyFields(req.body ?? {},[]);const result=await service.archiveGuest({householdId,id:req.params.id,expectedRevision});const entry=identity(result,req.params.id);
    logger?.info?.('people.guest.archived',{guestId:req.params.id});res.set('ETag',`"${result.revision}"`).json(entry);
  }));
  router.delete('/guests/:id',handler(logger,async(req,res)=>{
    viewerFor(req,householdId,true);
    const service=installed(directory);
    const expectedRevision=revision(req);bodyFields(req.body ?? {},[]);
    try {
      const result=await service.purgeGuest({householdId,id:req.params.id,expectedRevision,references});
      logger?.info?.('people.guest.purged',{guestId:req.params.id});
      res.set('ETag',`"${result.revision}"`).json({person:{kind:'guest',id:req.params.id},purged:true});
    } catch (error) {
      const status=PURGE_STATUS[error.code];
      if (!status) throw error;
      logger?.warn?.('people.guest.purge_refused',{guestId:req.params.id,code:error.code});
      res.status(status).json({code:error.code,message:error.message,...(error.references ? {references:error.references} : {})});
    }
  }));
  return router;
}
