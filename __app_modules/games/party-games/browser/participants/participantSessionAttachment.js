/** A launch payload's participant ref as the runtime id and identity the session header carries. */
function seatOf(participant) {
  const separator = participant?.ref?.indexOf(':') ?? -1;
  const kind = separator > 0 ? participant.ref.slice(0, separator) : null;
  const id = separator > 0 ? participant.ref.slice(separator + 1) : null;
  if ((kind !== 'user' && kind !== 'guest') || !id) throw Error('Invalid launch participant');
  return {id: kind === 'guest' ? `guest:${id}` : id, name: participant.display?.name, avatar: participant.display?.avatar ?? null, identity: {kind, id}};
}

/**
 * Validate an attachment against the Gaming session it actually references. With
 * an item launch (`{payload, runtimeRef}`), the session must be the launch's
 * runtime, carry launch metadata, and seat exactly the payload's people in order.
 */
export function participantSessionAttachment({itemLaunch, explicitSession, sessionHeader}) {
  const metadata = sessionHeader?.launch?.participant_launch;
  const definition = sessionHeader?.artifacts?.rules_definition?.id;
  if (!sessionHeader?.session_id || (explicitSession && explicitSession !== sessionHeader.session_id)) throw Error('Attached session identity does not match');
  if (metadata && (metadata.schema !== 'participant-session-attachment/v1' || (metadata.source_ref && (metadata.source_ref.schema !== 'participant-launch-ref/v1' || !metadata.source_ref.provider || !metadata.source_ref.ref)) || !metadata.launch_id || !metadata.snapshot_hash)) throw Error('Invalid participant session metadata');
  if (itemLaunch) {
    const {payload, runtimeRef} = itemLaunch;
    if (runtimeRef?.provider !== 'gaming' || runtimeRef.id !== sessionHeader.session_id || !metadata) throw Error('Launch does not match attached session');
    const expected = (payload?.participants ?? []).map(seatOf);
    const actual = sessionHeader.participants?.map(p => ({id:p.id,name:p.name,avatar:p.avatar ?? null,identity:p.identity}));
    if (!actual || JSON.stringify(expected) !== JSON.stringify(actual)) throw Error('Launch roster does not match attached session');
  }
  return {sessionId:sessionHeader.session_id, definitionId:definition, returnTo:metadata?.return_to || null};
}
