import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import TargetPicker from './TargetPicker.jsx';

afterEach(cleanup);
const targets = [{ type: 'device', id: 'A', label: 'Kitchen phone' }];
it('disables grant when eligible targets are empty', () => {
  const onPreview = vi.fn();
  render(<MantineProvider><TargetPicker targets={[]} onPreview={onPreview} /></MantineProvider>);
  expect(screen.getByText('No eligible targets')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Preview assignment' }).disabled).toBe(true);
});
it('offers the eligible label and clears selection when the subject changes', () => {
  const onPreview = vi.fn();
  const ui = subject => <MantineProvider><TargetPicker targets={targets} subject={subject} roleId="teacher" onPreview={onPreview} /></MantineProvider>;
  const { rerender } = render(ui({ kind: 'person', id: 'pat' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Kitchen phone' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview assignment' }));
  expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({ kind: 'assign', assignment: expect.objectContaining({ resource: { type: 'device', id: 'A' } }) }));
  rerender(ui({ kind: 'person', id: 'ola' }));
  expect(screen.getByRole('button', { name: 'Preview assignment' }).disabled).toBe(true);
});
