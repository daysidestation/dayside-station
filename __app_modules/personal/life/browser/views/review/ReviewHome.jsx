import { addCalendarDays } from '@/lib/calendarDay.js';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { getUser } from '@/lib/auth.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { Button, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import LoginScreen from "../../../../../../frontend/src/modules/Auth/LoginScreen.jsx";
import { DataSlot, dataOutcome, Skeleton, SkeletonText } from '@/lib/ui';
import { useReviews } from "../../hooks/useReviews.js";
import { ReviewFlow } from "./ReviewFlow.jsx";
import { SealedReview } from "./SealedReview.jsx";
import { rowStatus } from "./reviewText.js";

export function ReviewListShape({ count = 3 }) {
  return <Stack gap="sm" aria-hidden="true">
    {Array.from({ length: count }, (_, index) => (
      <Group key={index} justify="space-between" wrap="nowrap">
        <Stack gap={0} style={{ flex: 1 }}>
          <Text><SkeletonText width="85%" /></Text>
          <Text size="sm"><SkeletonText width="60%" /></Text>
        </Stack>
        <Skeleton width="8ch" height="var(--ds-control-touch-target)" />
      </Group>
    ))}
  </Stack>;
}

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
  const { status, reviews, refresh, refreshFailed, api } = useReviews();
  const [opened, setOpened] = useState(null);
  const [signedOut, setSignedOut] = useState(false);
  const { state } = useLocation();
  const account = getUser()?.sub;
  const { enabled } = useLifeFeatures();
  const [form, setForm] = useState(() => ({
    question: state?.question ?? (state?.weekly ? 'What do I want to remember about this week?' : ''),
    start: state?.period?.start ?? '',
    through: state?.period?.end ? addCalendarDays(state.period.end, -1) : '',
    zone: browserZone(),
  }));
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
      else if (error?.kind === 'refused') setFailed('Check the question and the dates. Choose a period of at most 1,830 days.');
      else setFailed('Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const open = (id) => act(async () => setOpened(await api.load(id)));
  const start = () => act(async () => {
    const made = await api.create(form.question.trim(), { start: form.start, end: addCalendarDays(form.through, 1), zone: form.zone.trim() });
    setOpened({ review: made.review, unavailable: [], notes: null });
    setForm({ question: '', start: '', through: '', zone: form.zone });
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
  if (status === 'unavailable') return <Text role="status">Review is not available on this install.</Text>;


  if (opened) {
    return (
      <Stack gap="md">
        {opened.review.status === 'sealed' && (
          <Group><Button variant="subtle" onClick={close}>Back to reviews</Button></Group>
        )}
        {/* The session ended mid-review: sign in above, and the text below is still there to save. */}
        {signedOut && signIn}
        {opened.review.status === 'sealed'
          ? <SealedReview key={`sealed-${opened.review.id}`} api={api} opened={opened} onSignedOut={() => setSignedOut(true)} />
          : <ReviewFlow key={opened.review.id} api={api} opened={opened} onClose={close} onSignedOut={() => setSignedOut(true)}
              onSealed={(review) => setOpened({ review, unavailable: opened.unavailable ?? [], notes: opened.notes ?? null })} />}
      </Stack>
    );
  }

  let year;
  try {
    year = Number(new Intl.DateTimeFormat('en-US', { timeZone: form.zone.trim(), year: 'numeric' }).format(new Date()));
  } catch {
    // The zone may be incomplete while editing.
  }
  // The person selects the last day to include. The API stores an exclusive boundary.
  const dateError = form.start && form.through && (
    form.start > form.through ? 'Choose the first date or a later day.' :
    form.through > addCalendarDays(form.start, 1829) ? 'Choose at most 1,830 days.' : null);
  const ready = status === 'ready' && Boolean(form.question.trim() && form.start && form.through && !dateError && year);
  return (
    <div className="life-review">
      <h2>Reflect</h2>
      <p className="life-muted">{account ? 'These reviews are private to ' + account + '.' : 'Only the signed-in account can open these reviews.'}</p>
      {failed && <Text role="alert" size="sm" c="var(--ds-danger)">{failed}</Text>}
      <div className="life-review-layout">
        <section>
          <h3>Start a review</h3>
          <Stack gap="sm">
            <Text size="sm">Write from memory first. Then compare your recollection with your records. Save at any step.</Text>
            <TextInput label="Question" maxLength={500} placeholder="One question about a stretch of your life" value={form.question}
              onChange={(event) => setForm({ ...form, question: event.currentTarget.value })} />
            <Group gap="xs">
              <Button variant="subtle" disabled={busy || Boolean(form.question.trim())}
                onClick={() => setForm({ ...form, question: 'When did I feel most connected to my family?' })}>
                Try a question about family
              </Button>
              {year && [year - 1, year].map(y => (
                <Button key={y} variant="default" disabled={busy}
                  onClick={() => setForm({ ...form, start: y + '-01-01', through: y + '-12-31' })}>
                  Review {y}
                </Button>
              ))}
            </Group>
            <Group align="start">
              <TextInput type="date" label="From" value={form.start}
                onChange={(event) => setForm({ ...form, start: event.currentTarget.value })} />
              <TextInput type="date" label="Through"
                error={dateError || undefined} value={form.through}
                onChange={(event) => setForm({ ...form, through: event.currentTarget.value })} />
            </Group>
            <TextInput maw="21rem" label="Time zone" error={!year ? 'Enter a time zone such as America/Denver.' : undefined} description="Dates in this review are read in this zone." value={form.zone}
              onChange={(event) => setForm({ ...form, zone: event.currentTarget.value })} />
            <Group><Button disabled={busy || !ready} onClick={start}>Start</Button></Group>
          </Stack>
        </section>
        <aside>
          <div className="life-row">
            <h3>Your reviews</h3>
            {enabled('notes') && <Link className="life-action" to="/notes" target="_blank" rel="noopener noreferrer">Open Notes in a new tab</Link>}
          </div>
          <DataSlot componentId="ReviewHome" regionId="ReviewList" name="reviews" placeholder={ReviewListShape} onRetry={refresh} refreshFailed={refreshFailed}
            outcome={dataOutcome({ data: status === 'ready' ? reviews : null, error: status === 'error' })}
            empty={<Text size="sm" c="dimmed">No reviews yet.</Text>}>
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
          </DataSlot>
        </aside>
      </div>
    </div>
  );
}
