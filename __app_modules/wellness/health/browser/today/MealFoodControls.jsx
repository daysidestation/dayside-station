import { useMealDrafts, useMealField } from "./useMealDrafts.js";
import { useFoodMutation } from "../operations/useFoodMutation.js";
import { useMediaQuery } from '@mantine/hooks';
import { ActionIcon, Button, Menu, NativeSelect, Tooltip, VisuallyHidden } from '@mantine/core';
import { createAppLogger } from "../../../../../frontend/src/lib/ui/createAppLogger.js";
import { IconChecklist, IconCheck, IconWand, IconEdit, IconLayersIntersect } from '@tabler/icons-react';

function MealTool({ label, icon: Icon, children, ...props }) {
  return <Tooltip label={label} withArrow openDelay={350} events={{ hover: true, focus: true, touch: false }}>
    <ActionIcon variant="subtle" size={44} aria-label={label} {...props}>
      <Icon size={17} stroke={1.7} aria-hidden="true" />{children}
    </ActionIcon>
  </Tooltip>;
}

const logger = createAppLogger('health').child('meal-food-controls');
const idOf = row => row.uuid || row.id;
const nameOf = row => row.name || row.label || row.item;

export function MealFoodControls({ mealDrafts, date, bucket, rows, selectedIds, selecting, onSelectionMode, onChanged, extraActions, renderHeader = tools => tools }) {
  const localDrafts = useMealDrafts(date);
  const drafts = mealDrafts ?? localDrafts;
  const foodAPI = useFoodMutation(rows);
  const [panel, setPanel] = useMealField(drafts, `${bucket}:panel`, null);
  const [name, setName] = useMealField(drafts, `${bucket}:name`, '');
  const [groups, setGroups] = useMealField(drafts, `${bucket}:groups`, []);
  const [versions, setVersions] = useMealField(drafts, `${bucket}:versions`, {});
  const [members, setMembers] = useMealField(drafts, `${bucket}:members`, []);
  const [groupId, setGroupId] = useMealField(drafts, `${bucket}:groupId`, '');
  const [busy, setBusy] = useMealField(drafts, `${bucket}:busy`, false);
  const [error, setError] = useMealField(drafts, `${bucket}:error`, null);
  const [request] = useMealField(drafts, `${bucket}:request`, { current: null });
  const [running] = useMealField(drafts, `${bucket}:running`, { current: false });
  const foods = rows.filter(row => row.kind !== 'group');
  const selectedFoods = foods.filter(row => selectedIds.includes(idOf(row)));
  const canGroup = selectedFoods.length >= 2;
  const parents = rows.filter(row => row.kind === 'group');
  const allVersions = () => Object.fromEntries(rows.map(row => [idOf(row), row.version ?? 1]));
  const run = async action => {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null);
    try { await action(); }
    catch (err) { setError(err.message || 'Could not update this meal. Try again.'); logger.warn('meal-command.failed', {bucket,date,error:err.message}); }
    finally { running.current = false; setBusy(false); }
  };
  const command = async payload => {
    const body = { date,bucket,selectedIds,expectedVersions:allVersions(),...payload };
    const fingerprint = JSON.stringify(body);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint,operationId:crypto.randomUUID() };
    const result = await foodAPI('api/v1/health/nutrition/meal-command',{...body,operationId:request.current.operationId},'POST');
    request.current = null; setPanel(null); onChanged(result);
  };
  const suggest = () => run(async () => {
    const result = await foodAPI('api/v1/health/nutrition/meal-suggestions',{date,bucket,selectedIds},'POST');
    setGroups(result.groups || []); setVersions(result.expectedVersions || allVersions()); setPanel('smart');
  });
  const editGroup = id => {
    setGroupId(id); setMembers(rows.filter(row => row.parentId === id).map(idOf));
  };
  const narrow = useMediaQuery('(max-width: 450px)', false, { getInitialValueInEffect: false });
  const compact = narrow && typeof extraActions === 'function';
  const edit = () => { editGroup(idOf(parents[0])); setPanel('membership'); };
  const group = () => { setName(''); setPanel('group'); };
  const inMenu = compact && (canGroup || foods.length >= 2 || parents.length > 0) ? <>
    {canGroup && <Menu.Item disabled={busy} onClick={group}>Group selected foods ({selectedFoods.length})</Menu.Item>}
    {foods.length >= 2 && <Menu.Item disabled={busy} onClick={suggest}>Suggest groups</Menu.Item>}
    {!!parents.length && <Menu.Item disabled={busy} onClick={edit}>Edit groups</Menu.Item>}
    <Menu.Divider />
  </> : null;
  const tools = <div className="health-meal-tools">
    <MealTool data-select-foods label={selecting ? 'Done selecting' : 'Select foods'}
      icon={selecting ? IconCheck : IconChecklist} variant={selecting ? 'light' : 'subtle'}
      onClick={() => onSelectionMode(!selecting)} disabled={busy} />
    {!compact && (selecting || canGroup) && <MealTool label="Group selected foods" icon={IconLayersIntersect}
      disabled={busy || !canGroup} style={canGroup ? undefined : { visibility: 'hidden' }}
      onClick={group}>
      <VisuallyHidden>Group ({selectedFoods.length})</VisuallyHidden>
    </MealTool>}
    {!compact && foods.length >= 2 && <MealTool label="Suggest groups" icon={IconWand}
      onClick={suggest} loading={busy && panel !== 'group'} />}
    {!compact && !!parents.length && <MealTool label="Edit groups" icon={IconEdit} disabled={busy}
      onClick={edit} />}
    {typeof extraActions === 'function' ? extraActions(inMenu) : extraActions}
  </div>;
  return <>
    {renderHeader(tools)}
    {panel ? <div className="health-meal-command-panel">
      {panel === 'group' ? <><label>Dish name<input type="text" aria-label="Dish name" value={name} onChange={e=>setName(e.target.value)} disabled={busy}/></label>
        <Button size="compact-xs" disabled={!canGroup || !name.trim() || busy} onClick={()=>run(()=>command({action:'group',name:name.trim(),selectedIds:selectedFoods.map(idOf)}))}>Create dish</Button></> : null}
      {panel === 'smart' ? <>
        {groups.length ? groups.map((group,index)=><div key={index}>
          <input type="text" aria-label={`Suggested dish ${index+1}`} value={group.name} disabled={busy} onChange={e=>setGroups(prev=>prev.map((g,i)=>i===index?{...g,name:e.target.value}:g))}/>
          {foods.filter(row=>!selectedIds.length || selectedIds.includes(idOf(row))).map(row=><label className="ds-touch-target" key={idOf(row)}><input type="checkbox" disabled={busy} checked={group.selectedIds.includes(idOf(row))} onChange={e=>setGroups(prev=>prev.map((g,i)=>i===index?{...g,selectedIds:e.target.checked?[...g.selectedIds,idOf(row)]:g.selectedIds.filter(id=>id!==idOf(row))}:g))}/>{nameOf(row)}</label>)}
        </div>) : <span>No groups suggested for these foods.</span>}
        {groups.length ? <Button size="compact-xs" disabled={busy || groups.some(g=>!g.name.trim() || g.selectedIds.length<2)} onClick={()=>run(()=>command({action:'groups',groups,selectedIds:[...new Set(groups.flatMap(group=>group.selectedIds))],expectedVersions:versions}))}>Apply suggested groups</Button> : null}
      </> : null}
      {panel === 'membership' ? <>
        <label>Dish<NativeSelect aria-label="Dish to edit" value={groupId} disabled={busy} onChange={e=>editGroup(e.target.value)} data={parents.map(row=>({value:idOf(row),label:nameOf(row)}))}/></label>
        {foods.map(row=><label className="ds-touch-target" key={idOf(row)}><input type="checkbox" disabled={busy} checked={members.includes(idOf(row))} onChange={e=>setMembers(prev=>e.target.checked?[...prev,idOf(row)]:prev.filter(id=>id!==idOf(row)))}/>{nameOf(row)}</label>)}
        <div className="health-meal-command-actions"><Button size="compact-xs" disabled={busy} onClick={()=>run(()=>command({action:'membership',groupId,selectedIds:members}))}>Save members</Button>
        <Button size="compact-xs" variant="subtle" disabled={busy} onClick={()=>run(()=>command({action:'ungroup',groupId}))}>Ungroup</Button></div>
      </> : null}
      <Button size="compact-xs" variant="subtle" disabled={busy} onClick={()=>setPanel(null)}>Cancel</Button>
    </div> : null}
    {error ? <div role="alert">{error}</div> : null}
  </>;
}
