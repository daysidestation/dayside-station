// browse/ArrangeOrder.jsx
// A list whose rows are put in order by dragging their grips, or by the arrow keys on one.
// The grips are for a computer; Move up and Move down are the rows' own, everywhere.
import React from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { IconGripVertical } from '@tabler/icons-react';
import { PlainButton } from '../shared/PlainButton.jsx';

const DRAG_PX = 5;

/** @param {{ids: string[], nameOf: (id: string) => string, onMove: (id: string, from: number, to: number) => void}} props */
export function OrderList({ ids, nameOf, onMove, className, label, children }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: DRAG_PX } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const place = (id) => `${ids.indexOf(id) + 1} of ${ids.length}`;
  const said = {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}, ${place(active.id)}.`,
    onDragOver: ({ active, over }) => over && `${nameOf(active.id)} is at ${place(over.id)}.`,
    onDragEnd: ({ active, over }) => over && `${nameOf(active.id)} was put down at ${place(over.id)}.`,
    onDragCancel: ({ active }) => `${nameOf(active.id)} is back where it was.`,
  };
  const end = ({ active, over }) => {
    if (over && over.id !== active.id) onMove(active.id, ids.indexOf(active.id), ids.indexOf(over.id));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={end}
      accessibility={{ announcements: said, screenReaderInstructions: { draggable: 'Press space to pick it up, the arrow keys to move it, space to put it down, and Escape to leave it where it was.' } }}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul className={className} aria-label={label}>{children}</ul>
      </SortableContext>
    </DndContext>
  );
}

/** One row. `children` gets the grip, or null where there is nothing to drag. */
export function OrderRow({ id, name, fixed = false, className, children, ...rest }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: fixed });
  const grip = (
    <PlainButton ref={setActivatorNodeRef} className="arrange-grip" aria-label={`Drag ${name} to another place`} disabled={fixed}
      {...attributes} {...listeners} role={undefined} aria-pressed={undefined}><IconGripVertical size={18} stroke={1.6} aria-hidden /></PlainButton>
  );
  return (
    <li ref={setNodeRef} className={className} data-dragging={isDragging || undefined} style={{ transform: CSS.Translate.toString(transform), transition }} {...rest}>
      {children(grip)}
    </li>
  );
}
