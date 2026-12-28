import React from 'react';
import { useLocation } from 'react-router-dom';
import { Group, Burger, Text, Anchor, Box } from '@mantine/core';
import { DaysideWordmark } from '../../lib/ui/AppChrome.jsx';
import { ColorSchemeMenu } from '../../lib/ui/ColorSchemeMenu.jsx';
import GuardedLink from './shared/GuardedLink.jsx';
import { useBreadcrumbLabels } from './shared/breadcrumbLabels.jsx';

// A segment that is an opaque id (32+ hex characters or a uuid, with or
// without a short word prefix such as "ap_" or "migration-") says nothing to
// a person reading it.
const HEX_ID = '[0-9a-f]{32,}';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const OPAQUE_ID = new RegExp(`^(?:[a-z]{1,16}[_-])?(?:${HEX_ID}|${UUID})$`, 'i');

function derivedLabel(part) {
  // A path segment is URL-encoded (a review permalink's `cue:va1` arrives as `cue%3Ava1`): show it decoded.
  let text = part;
  try { text = decodeURIComponent(part); } catch { /* a malformed escape stays as typed */ }
  if (OPAQUE_ID.test(text)) return '…';
  return text.charAt(0).toUpperCase() + text.slice(1).replace(/-/g, ' ');
}

/** The crumbs to show: a page's registered label wins; a null label hides the crumb. */
function visibleCrumbs(pathname, labels) {
  const pathParts = pathname.split('/').filter(Boolean);
  const crumbs = [];
  pathParts.forEach((part, idx) => {
    const path = '/' + pathParts.slice(0, idx + 1).join('/');
    if (labels.has(path)) {
      const label = labels.get(path);
      if (label !== null) crumbs.push({ path, label });
      return;
    }
    crumbs.push({ path, label: derivedLabel(part) });
  });
  return crumbs;
}

function AdminHeader({ opened, toggle, opener }) {
  const location = useLocation();
  const labels = useBreadcrumbLabels();

  const crumbs = visibleCrumbs(location.pathname, labels);
  const breadcrumbs = crumbs.map(({ path, label }, idx) => {
    const isLast = idx === crumbs.length - 1;

    return (
      <React.Fragment key={path}>
        {idx > 0 && (
          <Text
            component="span"
            aria-hidden="true"
            size="12px"
            c="var(--ds-text-low)"
            mx={6}
          >
            /
          </Text>
        )}
        {isLast ? (
          <Text
            component="span"
            aria-current="page"
            size="12px"
            fw={500}
            c="var(--ds-text-high)"
          >
            {label}
          </Text>
        ) : (
          <Anchor
            component={GuardedLink}
            to={path}
            size="12px"
            c="var(--ds-text-mid)"
            underline="never"
          >
            {label}
          </Anchor>
        )}
      </React.Fragment>
    );
  });

  return (
    <Group w="100%" gap="sm" className="admin-header">
      <Burger ref={opener} aria-label="Toggle admin navigation" aria-expanded={opened} opened={opened} onClick={toggle} className="admin-navigation-toggle" size="sm" />
      <DaysideWordmark app="Admin" linkComponent={GuardedLink} />
      <Box component="nav" aria-label="Breadcrumb" className="admin-breadcrumbs">
        {breadcrumbs}
      </Box>
      <Box ml="auto"><ColorSchemeMenu /></Box>
    </Group>
  );
}

export default AdminHeader;
