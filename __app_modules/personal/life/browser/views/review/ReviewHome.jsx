import { useState } from 'react';
import { Button, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import LoginScreen from "../../../../../../frontend/src/modules/Auth/LoginScreen.jsx";
import { ErrorState, LoadingState, SectionCard } from "../../components/index.js";
import { useReviews } from "../../hooks/useReviews.js";
import { ReviewFlow } from "./ReviewFlow.jsx";
import { SealedReview } from "./SealedReview.jsx";
import { rowStatus } from "./reviewText.js";

function browserZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * The Review tab. It shows the signed-in account's own reviews, whoever the
 * member selector shows. The open review is held in component state, so its id
 * never reaches the address bar.
 */
export function ReviewHome() {
  const { status, reviews, refresh, api } = useReviews();
  const [opened, setOpened] = useState(null);
  const [signedOut, setSignedOut] = useState(false);
  const [form, setForm] = useState(() => ({ question: '', start: '', end: '', zone: browserZone() }));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(null);

  const act = async (action) => {
    setBusy(true);
    setFailed(null);
    try {
      await action();
    } catch (error) {
      if (error?.kind === 'signin') setSignedOut(true);
      else if (error?.kind === 'missing') setFailed('That review could not be found.');
      else if (error?.code === 'review_limit') setFailed('This account has 200 reviews, which is the limit. No new review was started.');
      else if (error?.kind === 'refused') setFailed('Check the question and the dates. The end date must be after the start date.');
      else setFailed('Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const open = (id) => act(async () => setOpened(await api.load(id)));
  const start = () => act(async () => {
    const made = await api.create(form.question.trim(), { start: form.start, end: form.end, zone: form.zone.trim() });
    setOpened({ review: made.review, unavailable: [], notes: null });
    setForm({ question: '', start: '', end: '', zone: form.zone });
  });
  const close = () => { setOpened(null); refresh(); };
  const onLogin = () => { setSignedOut(false); refresh(); };

  const signIn = (
    <Stack gap="sm">
      <Text>Sign in to open your reviews. A review belongs to the signed-in account, and only that account can open it.</Text>
      <LoginScreen onLogin={onLogin} />
    </Stack>
  );

  if (status === 'signin' || (signedOut && !opened)) return <Stack gap="md"><Title order={3}>Review</Title>{signIn}</Stack>;
  if (status === 'loading') return <LoadingState label="reviews" />;
  if (status === 'unavailable') return <Text role="status">Review is not available on this install.</Text>;
  if (status === 'error') return <ErrorState label="Reviews" error="Reviews could not be loaded." onRetry={refresh} />;

  if (opened) {
    return (
      <Stack gap="md">
        <Group><Button variant="subtle" onClick={close}>Back to reviews</Button></Group>
        {/* The session ended mid-review: sign in above, and the text below is still there to save. */}
        {signedOut && signIn}
        {opened.review.status === 'sealed'
          ? <SealedReview key={`sealed-${opened.review.id}`} api={api} opened={opened} onSignedOut={() => setSignedOut(true)} />
          : <ReviewFlow key={opened.review.id} api={api} opened={opened} onClose={close} onSignedOut={() => setSignedOut(true)}
              onSealed={(review) => setOpened({ review, unavailable: opened.unavailable ?? [], notes: opened.notes ?? null })} />}
      </Stack>
    );
  }

  const ready = Boolean(form.question.trim() && form.start && form.end && form.zone.trim());
  return (
    <Stack gap="lg">
      <Title order={3}>Review</Title>
      <Text size="sm" c="dimmed">Reviews belong to the signed-in account. Nobody else can open them.</Text>
      {failed && <Text role="alert" size="sm" c="red">{failed}</Text>}

      <SectionCard title="Your reviews">
        {reviews.length === 0 ? <Text size="sm" c="dimmed">No reviews yet.</Text> : (
          <Stack gap="sm">
            {reviews.map((row) => (
              <Group key={row.id} justify="space-between" wrap="wrap">
                <Stack gap={0}>
                  <Text>{row.question}</Text>
                  <Text size="sm" c="dimmed">{rowStatus(row)}</Text>
                </Stack>
                <Button variant="default" disabled={busy} aria-label={`Open: ${row.question}`} onClick={() => open(row.id)}>Open</Button>
              </Group>
            ))}
          </Stack>
        )}
      </SectionCard>

      <SectionCard title="Start a review">
        <Stack gap="sm">
          <TextInput label="Question" placeholder="One question about a stretch of your life" value={form.question}
            onChange={(event) => setForm({ ...form, question: event.currentTarget.value })} />
          <Group grow>
            <TextInput type="date" label="From" value={form.start}
              onChange={(event) => setForm({ ...form, start: event.currentTarget.value })} />
            <TextInput type="date" label="Up to (not included)" value={form.end}
              onChange={(event) => setForm({ ...form, end: event.currentTarget.value })} />
          </Group>
          <TextInput label="Time zone" description="Dates in this review are read in this zone." value={form.zone}
            onChange={(event) => setForm({ ...form, zone: event.currentTarget.value })} />
          <Group><Button disabled={busy || !ready} onClick={start}>Start</Button></Group>
        </Stack>
      </SectionCard>
    </Stack>
  );
}
