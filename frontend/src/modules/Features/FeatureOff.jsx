import { useContext, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Center, Stack, Text, Title } from '@mantine/core';
import { PublicAuthContext } from '../Auth/PublicAuthContext.jsx';

const RECHECK_MS = 60_000;

export const isUnder = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

/** The switched-off feature that `matches`, or null. Everything is on until the server says otherwise. */
export function useFeatureOff(matches) {
  return useContext(PublicAuthContext)?.featuresOff?.find(matches) ?? null;
}

export function useWidgetHost() {
  const auth = useContext(PublicAuthContext);
  return {
    featureOff: (id, name) => auth?.featuresOff?.find(feature =>
      id === undefined ? feature.screenApps?.includes(name) : feature.id === id),
    recovery: feature => <FeatureOff feature={feature} />,
  };
}

/** Shown in place of an app the household switched off. Comes back by itself once it is on. */
export function FeatureOff({ feature }) {
  const reload = useContext(PublicAuthContext)?.reload;
  useEffect(() => {
    if (!reload) return undefined;
    const timer = setInterval(() => { void reload(); }, RECHECK_MS);
    return () => clearInterval(timer);
  }, [reload]);
  return (
    <Center mih="100dvh" p="xl" role="status">
      <Stack gap="xs" align="center" maw={420}>
        <Title order={2} ta="center">{feature.title} is turned off</Title>
        <Text ta="center" c="dimmed">An admin can turn it back on in Admin, under Features.</Text>
      </Stack>
    </Center>
  );
}

/** Covers the page routes. Apps opened inside a screen are covered by AppContainer. */
export function FeaturePages({ children }) {
  const { pathname } = useLocation();
  const feature = useFeatureOff(({ pages }) => pages.some(page => isUnder(pathname, page)));
  return feature ? <FeatureOff feature={feature} /> : children;
}
