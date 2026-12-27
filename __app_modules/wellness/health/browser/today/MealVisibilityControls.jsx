import { createPortal } from 'react-dom';
import { Button, Menu } from '@mantine/core';
import { IconEye, IconEyeOff, IconPlus } from '@tabler/icons-react';

export function MealVisibilityControls({ hideEmpty, onHideEmptyChange, hidden, onReveal, empty, status, toolbarTarget }) {
  const label = hideEmpty ? 'Show all' : 'Hide empty meals';
  const Icon = hideEmpty ? IconEye : IconEyeOff;
  const add = hidden.length > 0 && <Menu returnFocus={false} position="bottom-end">
    <Menu.Target><Button type="button" aria-label="Add meal" title="Add meal" variant="light" size="compact-sm" mih={44}>
      <IconPlus aria-hidden size={18} /><span>Add meal</span>
    </Button></Menu.Target>
    <Menu.Dropdown>
      {hidden.map(({ id, label }) => <Menu.Item key={id} mih={44} onClick={() => onReveal(id)}>{label}</Menu.Item>)}
    </Menu.Dropdown>
  </Menu>;
  const toolbar = <div className="health-meal-visibility">
    {!empty && add}
    <Button type="button" aria-label={label} title={label} size="compact-sm" variant="subtle" mih={44}
      disabled={!onHideEmptyChange} onClick={() => onHideEmptyChange(!hideEmpty)}>
      <Icon aria-hidden size={18} /><span>{label}</span>
    </Button>
  </div>;
  return <>
    {toolbarTarget ? createPortal(toolbar, toolbarTarget) : toolbar}
    {status}
    {empty && <div className="health-meal-visibility"><span>No meals logged</span>{add}</div>}
  </>;
}
