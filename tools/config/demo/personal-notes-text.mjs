/** Notes for the demo, by role: { notebook: [[days ago, title, body]] }. All written for this demo. */
export const NOTES = {
  organizer: {
    Household: [
      [2, 'Things that live in the wrong place', '- Honey: in the piano bench\n- One mitten: in the bread box\n- The good scissors: nobody will say\n\nRule from today: ask before moving the honey.'],
      [16, 'Bills and when they come', 'Power on the 9th. Water on the 12th. Internet on the 15th.\n\nPay them the same evening, with tea.'],
      [24, 'Rainy day box', 'Cards, string, two flashlights, crackers, a book nobody has finished.\n\nCheck the flashlights each season.'],
    ],
    'School planning': [
      [4, 'Geometry with a bow', 'An arc is easier to love when it ends in a target.\n\n1. Measure twenty paces.\n2. Draw the flight on graph paper.\n3. Ask where the top of the curve is.\n4. Go outside and check.'],
      [22, 'Preschool ideas', 'Count jars. Sort lids. Paint with water on the back step.\n\nTwelve minutes is plenty.'],
    ],
    Resonance: [[8, 'A line I want to keep', 'The long table was never about the food.'], [25, 'Something overheard', 'A small voice said, "I can share, but slowly." So can I.']],
  },
  rider: {
    Rides: [
      [1, 'Three of four', 'Harbor loop, wind from the left. Then wind from the right.\n\nOne more ride and the week counts.'],
      [12, 'The hill', 'No stops.\n\nBreakfast: eggs and greens. Gear: the easy one. Pride: large.'],
    ],
    Garage: [[9, 'Patch a tube', '1. Find the hiss with soapy water.\n2. Dry it.\n3. Rough it up a little.\n4. Glue, then wait. Really wait.\n5. Patch.'], [19, 'Dinghy parts', '- Two ribs\n- Copper nails\n- A dry week']],
  },
  archer: {
    Practice: [[1, 'Today', 'Six out of ten. Wind helped once. Not counting that one.'], [10, 'Hedge', 'Two arrows found. One bird annoyed.']],
    'Giving jar': [[5, 'Count', 'Fourteen coins. Two are buttons. Buttons are also useful.'], [18, 'Delivered', 'Full jar to the food shelf. Start again.']],
  },
  pianist: {
    Music: [[2, 'Fix', 'Left hand is late in bar nine. Whistle it first.'], [13, 'Songs to learn', 'The fast one. The boat one. The one from the hallway.']],
    Coins: [[6, 'Saved', 'Eleven. Need twenty for the game. No snacks until then. Maybe one snack.']],
  },
  detective: {
    'Matter of the biscuit tin': [
      [3, '1. The facts as observed', '## Situation\nAt 2:10 in the afternoon the tin held nine biscuits. At 2:40 it held six.\n\n## Physical evidence\n- Crumbs leading east, at a height of about two feet\n- A smear on the lid, golden, sticky, faintly of clover\n- The step stool, moved four inches\n\n## People in the house\nSix, of whom two were asleep and one was at the piano, audibly.\n\n## First conclusion\nThe visitor was short, unhurried and fond of honey. I have a name in mind. I shall wait for a confession, which I expect to be hummed.'],
      [2, '2. Interviews', '| Witness | Claim | Remarks |\n|---|---|---|\n| The cook | "I counted nine." | Reliable. Counts everything. |\n| The cyclist | "I was in the garage." | Oil on both hands supports this. |\n| The archer | "I gave mine away." | In character. |\n| The youngest | Offered me a biscuit. | Conclusive. |'],
      [1, '3. Resolution', 'The case is closed. The remaining biscuit was shared in three parts.\n\nRecommendation: a second tin, on a lower shelf, clearly intended to be found.'],
    ],
    Chess: [
      [7, 'Endgame with one extra pawn', 'Keep the king in front of the pawn, never behind it. Take the opposite square. Then wait politely.\n\nI explained this to the household. Two people listened. One of them was a cat, and it was not our cat.'],
      [26, 'On losing to a thirteen-year-old', 'I gave up a bishop on move eighteen because I was watching the window. The young archer sees a gap at once.\n\nLesson: finish looking at the board before looking at the weather.'],
    ],
    Observations: [
      [14, 'Boot prints at the back step', 'Three sets.\n\n1. Broad, deep at the heel: a strong man carrying something heavy, probably spinach.\n2. Narrow and long: the head of the house, in a hurry.\n3. Very small, and in a circle: dancing.\n\nMeasured with a school ruler. Error of about a quarter inch.'],
      [27, 'Who whistles, and when', 'Recorded over seven mornings.\n\n- Before breakfast: rising notes, always unfinished\n- After practice: the same tune, finished\n\nInference: the piano answers a question the whistle asks.'],
    ],
  },
  visitor: { 'Visit list': [[3, 'Films to see together', '- One with a storm\n- One with singing\n- One where the dog is fine at the end'], [20, 'Singalong order', 'Fast, fast, slow, silly, slow, home.']] },
};

/** One short note on most days: { role: [notebook, time, chance, [bodies]] }. */
export const DAY_NOTES = {
  organizer: ['Household', '08:20', 0.8, ['Soup tonight. Bread if anyone passes the bakery.\n\nAsk who borrowed the tape.', 'Library books by the door. Shoes also by the door, please.', 'Fractions first. Then outside while the light is good.', 'Bills are paid. The kettle may be celebrated.', 'Two lunches at home, three out. Label them this time.']],
  rider: ['Rides', '07:40', 0.6, ['Cold start, warm finish. Chain is dry again.', 'Short loop. Long breakfast.', 'Headwind out. Headwind back. I have questions.', 'Skipped the hill. The hill will remember.', 'Good legs. Picked greens on the way in.']],
  archer: ['Practice', '16:50', 0.5, ['Five of ten. Rushed the last three.', 'Seven! Then a sneeze.', 'Shorter practice. Essay is winning.', 'New string. Everything lands left.']],
  pianist: ['Music', '17:20', 0.5, ['Bar nine is better. Bar ten is worse.', 'Played it slow. It sounded like a different song. Keep that one.', 'Whistled the left hand all through lunch.', 'Two clean times in a row.']],
  // Every day. He would not miss one.
  detective: ['Observations', '12:10', 1, ['## Morning report\n\n- 7:05: footsteps, two pairs, one hopping\n- 7:40: the back door, opened by someone carrying a wheel\n- 9:15: a smell of toast with no toast in evidence\n\n**Conclusion:** eaten standing up.', '## The missing teaspoon\n\n1. The drawer holds eleven.\n2. The jar of honey holds one.\n\nI consider the matter closed, and the jar sticky.', '## Weather and temper\n\nWind from the harbor since dawn. Hats: two lost, one recovered. The cyclist spoke to the wind directly.\n\n**To watch:** the garden gate, which squeaks on a rising note.', '## On the stairs\n\nThe fourth step creaks for adults only. The youngest has worked this out and uses the edge.\n\n**Action:** none. I admire it.']],
};
