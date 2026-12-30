import { Link, Navigate } from 'react-router-dom';
import { Button } from '@mantine/core';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';

export default function SetupReminder({ admin = false }) {
  const { data, loading } = useApiResource('api/v1/admin/setup', { dedupe: false, label: 'setup-reminder' });
  const pending = ['services', 'library', 'review'].includes(data?.onboarding?.step);
  if (admin) {
    if (loading && !data) return <span>Checking setup…</span>;
    return <Navigate to={pending ? '/admin/household/setup' : 'content/lists/menus'} replace />;
  }
  return pending ? <Button component={Link} to="/admin/household/setup" variant="light">Continue setup</Button> : null;
}
