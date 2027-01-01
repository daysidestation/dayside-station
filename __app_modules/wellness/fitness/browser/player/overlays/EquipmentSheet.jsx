import React, { useCallback, useState } from 'react';
import { DaysideMediaPath } from '@/lib/api.mjs';
import { useFitnessContext } from '../../context/FitnessContext.jsx';
import { GENERIC_EQUIPMENT_FALLBACK_SRC } from '../../shared/EquipmentGlyph.jsx';
import { equipmentPeople, personName } from '../equipmentPeople.js';
import EquipmentPicker, { EquipmentDialog, PersonPhoto } from './EquipmentPicker.jsx';
import './EquipmentSheet.scss';

/**
 * Every machine and who is on it, whether or not it is sending anything: the
 * way onto a bike before its first turn, and the only way onto equipment that
 * has no card in the sidebar.
 */
export default function EquipmentSheet({ onClose }) {
  const { equipment = [], fitnessSessionInstance: session, assignEquipmentUser,
    activeHeartRateParticipants, usersConfigRaw } = useFitnessContext();
  const [pickFor, setPickFor] = useState(null);
  const closePicker = useCallback(() => setPickFor(null), []);
  const groups = equipmentPeople({ participants: activeHeartRateParticipants, usersConfig: usersConfigRaw });
  const riderOf = (id) => session?.getEquipmentRider?.(id) || null;
  const machines = (Array.isArray(equipment) ? equipment : []).filter((entry) => entry?.id);
  return <>
    <EquipmentDialog title="Who’s on what" note="Just for today. The usual riders come back tomorrow."
      active={!pickFor} onClose={onClose}>
      <div className="equipment-sheet">
        {machines.map(({ id, name }) => {
          const rider = riderOf(id);
          const riderName = rider ? personName(groups, rider) || rider : 'Nobody';
          return <button key={id} type="button" onClick={() => setPickFor({ id, name: name || id })}>
            <img className="equipment-sheet__machine" src={DaysideMediaPath(`/static/img/equipment/${id}`)} alt=""
              onError={(event) => { event.currentTarget.src = GENERIC_EQUIPMENT_FALLBACK_SRC; }} />
            <span><b>{name || id}</b><em data-empty={!rider}>{riderName}</em></span>
            {rider && <PersonPhoto id={rider} />}
          </button>;
        })}
      </div>
    </EquipmentDialog>
    {pickFor && <EquipmentPicker title={`Who is on the ${pickFor.name}?`} groups={groups}
      currentUserId={riderOf(pickFor.id)} onAssign={(userId) => assignEquipmentUser?.(pickFor.id, userId)} onClose={closePicker} />}
  </>;
}
