import { useBankRead } from './useBankRead.js';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { BankShape } from '../LaunchShapes.jsx';
/**
 * The kid Bank on its own page (`/app/bank`, `/app/bank/<id>`), outside the
 * Fitness frame: for testing and looking at it in an ordinary browser.
 *
 * There is no fingerprint reader here, so the Door shows the household's
 * faces (from `GET /economy/market/people`) and `/app/bank/<id>` opens that
 * child's bank at once. Reading a bank needs no finger. Moving coins still
 * does: every confirm sheet waits for a finger at the garage reader, so this
 * page cannot spend, give or cash out anything on its own.
 */
import { marketApi } from '../market/marketApi.js';
import { BankIdentityProvider } from './identityContext.js';
import BankApp from './BankApp.jsx';
import './StandaloneBank.scss';

export default function StandaloneBank({ person = null }) {
  // A different launch must never reuse names or pending replies from this visit.
  return <Roster key={person} person={person} />;
}

async function readPeople() {
  const result = await marketApi.people().catch(() => ({ ok: false }));
  return result.ok && !Array.isArray(result.value) ? { ok: false } : result;
}

function Roster({ person }) {
  const { data: roster, outcome, reload } = useBankRead(readPeople);
  // A direct link can still read the account when there are no faces to display.
  const bank = roster && (
    <BankIdentityProvider value={null}>
      <BankApp config={{ people: roster }} roster={roster} deviceId="browser" initialPerson={person} />
    </BankIdentityProvider>
  );
  return (
    <DataSlot className="bank-standalone" componentId="bank" regionId="roster" name="bank"
      outcome={outcome} placeholder={BankShape} onRetry={reload} empty={bank}>
      {bank}
    </DataSlot>
  );
}
