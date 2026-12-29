import { render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it } from 'vitest';
import { InstructApp } from './InstructApp.jsx';

function NativePanel() {
  const { pathname, search, hash } = useLocation();
  return <output>{pathname + search + hash}</output>;
}

it.each(['teacher', 'teacher-next'])('retains the complete %s bookmark and learner day when returning to Courses', async base => {
  const query = '?section=math&tag=a&tag=b&return=%2Fschool%3Fday%3Doriginal';
  const path = '/school/' + base + '/students/a/day/2026-11-02' + query + '#lesson';
  render(<MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <InstructApp api={{ checkAccess: async () => true }} SchoolWorkspace={NativePanel} />
  </MemoryRouter>);
  expect(await screen.findByText(path)).toBeTruthy();
  expect(screen.getAllByRole('main')).toHaveLength(1);
  expect(screen.getByRole('link', { name: 'Courses' }).getAttribute('href'))
    .toBe('/instruct' + query + '&participantId=a&studyDay=2026-11-02#lesson');
});
