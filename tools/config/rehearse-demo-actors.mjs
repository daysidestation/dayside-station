/**
 * The actors of rehearse-demo.mjs: what people do in the windows of a scene
 * while its cue waits, and what must be seen once the cue was given. The scenes
 * themselves are the station's (virtual-devices.example.yml). Here is only what
 * hands and eyes do, by the scene's id and in the order of its cues:
 *
 *   act      before the cue's button is pressed
 *   see      after it, until the next one
 *   ends     what the scene promises at its end, beyond the numbers
 *   changes  who has more of what afterwards: a number exactly, 'more' or 'less'.
 *            Everything else in the household must be as it was.
 *
 * Each gets { windows, api, check, until, look, open }: the windows in the
 * scene's order, a read of the station, check(what, true or false, detail),
 * until(what, test, seconds), look(name) for an extra picture, and open(path)
 * for a window that is not in the scene.
 */
const button = (page, name) => page.getByRole('button', { name }).first();
const textOf = async (page) => (await page.locator('body').innerText()).replace(/\s+/g, ' ');
const says = (page, words) => async () => words.test(await textOf(page));

const printed = async (api, id) => (await api('admin/virtual-devices/state')).devices.find((device) => device.id === id).output;
const film = (page) => page.evaluate(() => {
  const video = [...document.querySelectorAll('video')].find(({ currentSrc }) => currentSrc.includes('slow-seasons'));
  return video && { title: decodeURIComponent(video.currentSrc).match(/\d\d (\w+)\.mp4/)?.[1], at: video.currentTime, paused: video.paused };
});
const plays = (page, title) => async () => { const now = await film(page); return now?.title === title && !now.paused && now.at > 0 && now; };
const minutes = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export const ACTORS = {
  'saturday-jobs-and-pay': {
    changes: { 'robin.silver': 2 },
    cues: [
      {
        async act({ api, memory }) { memory.receipts = JSON.stringify(await printed(api, 'receipt-printer')); },
        see: ({ api, until, memory }) => until('Robin\'s list comes out of the receipt printer', async () => JSON.stringify(await printed(api, 'receipt-printer')) !== memory.receipts, 30),
      },
      {
        async act({ windows: [robin], until }) {
          await button(robin, 'Wash the pots: I did it').click();
          await until('Robin\'s tablet says that the job waits', async () => !await button(robin, 'Wash the pots: I did it').isVisible(), 15);
        },
      },
      {
        async act({ windows: [, olive], open, until, look }) {
          // A second window that still shows the job when it is approved in the first one.
          const second = await open('/admin/economy/waiting');
          await olive.reload();
          const approve = (page) => page.getByRole('listitem').filter({ hasText: 'Wash the pots' }).getByRole('button', { name: 'Approve' });
          await approve(second).waitFor();
          await approve(olive).click();
          await until('the job leaves Olive\'s page', async () => await approve(olive).count() === 0, 15);
          await approve(second).click();
          await until('the second Approve is answered', async () => await approve(second).count() === 0, 15);
          await look('approved-twice');
          await second.close();
        },
        see: ({ windows: [robin], until }) => until('Robin\'s tablet says that the job is paid', async () => /Paid|Approved|Done/i.test(await robin.locator('[data-chore="wash-pots"]').innerText()), 30),
      },
    ],
  },

  'robin-piano-practice': {
    changes: { 'robin.piano': 'more' },
    cues: [
      {
        async act({ windows: [piano], until, look }) {
          await button(piano, 'Switch player').click();
          await piano.getByRole('dialog').getByText('Robin', { exact: true }).first().click();
          await button(piano, /^courses/i).click();
          await button(piano, /Scales and Chords/).click();
          await button(piano, /G major, with one sharp/).waitFor();
          await look('lessons');
          await button(piano, /G major, with one sharp/).click();
          await until('the lesson goes on from where he stopped', () => piano.evaluate(() => [...document.querySelectorAll('video')].some(({ currentTime, paused, duration }) => !paused && currentTime > 5 && duration > 5)), 30);
          await look('lesson');
        },
      },
      {
        async act({ windows: [piano] }) {
          await piano.goto(new URL('/piano', piano.url()).href);
          await button(piano, /^studio/i).click();
          await piano.waitForTimeout(2000);
        },
        see: ({ windows: [piano] }) => piano.waitForTimeout(12_000), // the scale, up and down
      },
      {
        async act({ windows: [piano], until }) {
          await piano.goto(new URL('/piano', piano.url()).href);
          await piano.locator('button, a').filter({ hasText: 'Bars 9–12' }).first().click();
          await until('the first note is marked', says(piano, /Play the first note/), 20);
        },
        async see({ windows: [piano], until, check, api, look }) {
          await until('the piano says "Still sharp!"', says(piano, /Still sharp!/i), 40);
          await look('still-sharp');
          const [last] = (await api('piano/users/robin/attempts?limit=1')).attempts;
          const notes = Object.values(last.parts).map(({ diagnostics }) => diagnostics);
          const sum = (what) => notes.reduce((all, each) => all + each[what], 0);
          check('every note is right', sum('expected_notes') > 0 && sum('matched_notes') === sum('expected_notes') && sum('wrong_notes') === 0,
            `${sum('matched_notes')} of ${sum('expected_notes')} right, ${sum('wrong_notes')} wrong`);
        },
      },
    ],
  },

  'family-race': {
    changes: { 'household.races': 1, 'household.workouts': 1, 'popeye.races': 1, 'robin.races': 1 },
    cues: [
      {
        see: ({ windows: [gym], until }) => until('both faces are on their bikes', async () => {
          const grid = await gym.locator('.cgh-grid').innerText();
          return /Robin/.test(grid) && !/Add rider/i.test(grid);
        }, 40),
      },
      {
        async act({ windows: [gym], until, look }) {
          await button(gym, /Ride it/i).click();
          await gym.waitForTimeout(2500);
          await look('to-your-bikes');
          await until('the race begins', async () => !/to your bikes/i.test(await textOf(gym)), 30);
        },
        see: ({ windows: [gym] }) => gym.waitForTimeout(60_000),
      },
      {
        // Longer than the scene says, so that a slow race is told from one that hangs.
        see: ({ windows: [gym], until }) => until('the race is over within seven minutes', () => gym.getByTestId('race-results').isVisible(), 420),
      },
      { see: ({ windows: [gym] }) => gym.waitForTimeout(8000) },
    ],
    async ends({ api, day, check }) {
      const { races } = await api(`fitness/cycle-races?date=${day}`);
      const all = Object.entries(races.at(-1)?.participants ?? {});
      const riders = all.filter(([id]) => !id.startsWith('ghost:')).map(([, rider]) => rider);
      check('both riders finish', riders.length === 2 && riders.every(({ final_time_s: time }) => time > 0),
        riders.map(({ display_name: name, final_distance_m: far, final_time_s: time }) => `${name} ${Math.round(far)} m${time ? ` in ${minutes(time)}` : ', not finished'}`).join('; ') || 'no race was recorded');
      const winner = all.find(([, { placement }]) => placement === 1)?.[1];
      check('somebody wins', Boolean(winner?.final_time_s), winner?.display_name);
    },
  },

  'mickey-worksheet': {
    changes: { 'mickey.silver': 1, 'mickey.lessons': 1 },
    cues: [
      {
        async act({ windows: [study], api, until, look, memory }) {
          memory.unfinished = await study.locator('[data-testid="board-day-count"]').count(); // one for each learner with work left
          const { last } = await api('admin/director/status');
          for (const digit of last.next.match(/code is (\d+)/)[1]) await study.getByRole('button', { name: digit, exact: true }).click();
          const before = JSON.stringify(await printed(api, 'paper-printer'));
          await button(study, /Print your worksheet/i).click();
          await until('the sheet comes out of the paper printer', async () => JSON.stringify(await printed(api, 'paper-printer')) !== before, 40);
          await look('printed');
        },
      },
      {
        async act({ api, memory }) { memory.receipts = JSON.stringify(await printed(api, 'receipt-printer')); },
        async see({ windows: [study], api, until, check, memory }) {
          await until('his result comes out of the receipt printer', async () => JSON.stringify(await printed(api, 'receipt-printer')) !== memory.receipts, 40);
          await until('all his circles at the study\'s screen are green', async () => await study.locator('[data-testid="board-day-count"]').count() < memory.unfinished, 30);
          const { sessions } = await api('school/lifecycle/learners/mickey/sessions');
          const [last] = sessions.filter(({ gradedAt }) => gradedAt).sort((a, b) => b.gradedAt.localeCompare(a.gradedAt));
          check('he passes with four of five', last.outcome?.result === 'passed' && last.gradedCorrectCount === 4 && last.gradedTotalCount === 5, `${last.gradedCorrectCount} of ${last.gradedTotalCount}, ${last.outcome?.result}`);
        },
      },
    ],
  },

  'olives-kitchen': {
    changes: { 'olive.foods': 2, 'olive.calories': 'more' },
    cues: [
      { see: ({ windows: [health], until }) => until('the spinach is in her day', says(health, /Can of spinach/), 20) },
      { see: ({ windows: [health] }) => health.waitForTimeout(5000) },
      { see: ({ windows: [health] }) => health.waitForTimeout(3000) },
      {
        async see({ windows: [health], until }) {
          await until('the weighed food is in her day', says(health, /Hearty/), 20);
          await health.waitForTimeout(8000); // the food is lifted, and the page has heard of it
          await until('no weight is left over', async () => !(await says(health, /not counted/)()), 5);
        },
      },
    ],
  },

  'bell-during-a-film': {
    changes: { 'household.next episode': 1, 'household.seconds of it seen': 'less' },
    cues: [
      {
        async act({ windows: [tv], until, memory, api, check }) {
          const { items: [{ title, resumePosition }] } = await api('queue/program/slow-seasons');
          await tv.keyboard.press('ArrowRight');
          await tv.waitForTimeout(800);
          await tv.keyboard.press('Enter');
          memory.film = await until('Summer plays', plays(tv, 'Summer'), 30);
          check('the film goes on where it stopped', title === '02 Summer' && Math.abs(memory.film.at - resumePosition) < 15, `${minutes(memory.film.at)}, stopped at ${minutes(resumePosition)}`);
          await tv.waitForTimeout(4000);
        },
        see: ({ windows: [tv], until }) => until('the front door shows in a corner of the TV', () => tv.locator('.pip-container--visible').isVisible(), 15),
      },
      {
        async see({ windows: [tv], until, memory }) {
          memory.film = await until('the film is paused', async () => { const now = await film(tv); return now?.paused && now; }, 10);
          await tv.waitForTimeout(3000);
        },
      },
      {
        async see({ windows: [tv], until, memory, check }) {
          const now = await until('the film plays again', plays(tv, 'Summer'), 10);
          check('it goes on from the same place', now.at >= memory.film.at - 1 && now.at < memory.film.at + 8, `paused at ${minutes(memory.film.at)}, on at ${minutes(now.at)}`);
          await tv.waitForTimeout(4000);
        },
      },
      { see: ({ windows: [tv], until }) => until('Summer ends', async () => (await film(tv))?.title !== 'Summer', 40) },
    ],
    async ends({ windows: [tv], until, look }) {
      if (!await film(tv)) { // back at the menu, where Slow Seasons is still the chosen one
        await tv.waitForTimeout(3000);
        await tv.keyboard.press('Enter');
      }
      await until('Autumn is next', plays(tv, 'Autumn'), 30);
      await look('autumn');
    },
  },
};
