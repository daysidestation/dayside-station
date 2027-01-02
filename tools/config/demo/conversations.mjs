/** Private supper conversations, saved locally without any delivery service. */
import { loadYamlForUpdate } from '../../../__backend/src/0_system/utils/FileIO.mjs';
import { YamlConversationDatastore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlConversationDatastore.mjs';
import { Conversation } from '../../../__backend/src/2_domains/messaging/entities/Conversation.mjs';
import { Message } from '../../../__backend/src/2_domains/messaging/entities/Message.mjs';
import { inGroup } from './household/people.mjs';
import { openWindow } from './household/progress.mjs';
import { isoAt, noLogger, openData, sameContent } from './personal-files.mjs';
import { shiftDate } from './random.mjs';
import { scriptDay, SCRIPT_DAYS } from './script.mjs';

// The first supper in the rotation falls on Tuesday, December 22, 2026.
const suppers = [
  ['Can you set the table?', 'I’ll bring the plates.'],
  ['Did you get the bread?', 'Two loaves, still warm.'],
  ['Where did the big pot go?', 'Bottom shelf by the stove.'],
  ['Will you slice the pears?', 'Sure, I’ll save the ends for Winnie.'],
  ['Who wants the last roll?', 'Split it with me?'],
  ['Should we eat outside?', 'I’ll wipe off the picnic table.'],
  ['Can you grate some cheese?', 'I found a wedge of cheddar.'],
  ['Did the timer go off?', 'Just now. The potatoes look good.'],
  ['Do we have any lemons?', 'Three in the basket by the door.'],
  ['Will you toss the salad?', 'Yes, dressing on the side.'],
  ['Can you check the rice?', 'It needs five more minutes.'],
  ['Where are the cloth napkins?', 'In the drawer under the towels.'],
  ['Should I warm up the soup?', 'Yes please, I’ll make toast.'],
  ['Can you pull up another chair?', 'I’ll get the folding one.'],
  ['Did you wash the berries?', 'They’re draining in the sink.'],
  ['Will you fill the pitcher?', 'I’ll add a few mint leaves.'],
  ['Is there room in the freezer?', 'Just enough for the extra sauce.'],
  ['Should I put tea on?', 'Yes, the apple kind please.'],
  ['Can you pick some basil?', 'I’ll bring the kitchen scissors out.'],
  ['Are the noodles ready?', 'Almost. Can you grab the strainer?'],
  ['Will you cut the pizza?', 'Eight slices coming up.'],
  ['Do we need more butter?', 'There’s a fresh stick in the fridge.'],
  ['Can you call everyone in?', 'I’ll start with the backyard crew.'],
  ['Where’s the blue serving bowl?', 'On the drying rack.'],
  ['Should we save a bowl for Dorothy?', 'I’ll put her name on it.'],
  ['Did the dough rise?', 'It’s halfway out of the bowl!'],
  ['Can you bring in the corn?', 'I’ll husk it on the porch.'],
  ['Will you pack up the leftovers?', 'Lunch for tomorrow is sorted.'],
];

export async function seedConversations(context) {
  const { dataDir, timeZone, users, dryRun } = context;
  const participants = inGroup('parents', users);
  const counts = { threads: 0, messages: 0 };
  if (participants.length !== 2) return counts;

  const dataService = openData(dataDir, participants[0]);
  const store = new YamlConversationDatastore({ dataService, logger: noLogger });
  const window = openWindow('conversations', context);
  for (let day = window.startDay; day <= window.today; day = shiftDate(day, 1)) {
    const ask = window.includes(day, 18 * 60);
    const reply = window.includes(day, 18 * 60 + 15);
    if (!ask && !reply) continue;

    const id = 'demo-supper-' + day;
    const lines = suppers[(scriptDay(day) + SCRIPT_DAYS - 1) % SCRIPT_DAYS];
    const turn = (index) => Message.createText({
      id: id + '-' + (index + 1), conversationId: id,
      senderId: participants[index], recipientId: participants[1 - index],
      text: lines[index], timestamp: isoAt(day, index ? '18:15' : '18:00', timeZone),
      metadata: { synthetic: true },
    });
    const question = turn(0);
    const thread = new Conversation({ id, participants, startedAt: question.timestamp, metadata: { synthetic: true } });
    thread.addMessage(question);

    // The store's forgiving read hides malformed YAML and drops unknown fields.
    // Require the complete original question on disk before adding a reply.
    const file = dataService.household.resolveDir('messaging/conversations/' + id);
    const existing = loadYamlForUpdate(file, value => value && typeof value === 'object');
    if (existing.found) {
      if (!reply || !sameContent(existing.value, thread)) continue;
    } else {
      if (!ask) continue;
      counts.threads++;
      counts.messages++;
    }
    if (reply) {
      thread.addMessage(turn(1));
      counts.messages++;
    }
    if (!dryRun) await store.save(thread);
  }
  if (!dryRun) window.close();
  return counts;
}
