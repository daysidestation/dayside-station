import React, { useState, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import RewardsModal from '../../../../__app_modules/learning/school/browser/rewards/RewardsModal.jsx';

const learner = { id: 'one', name: 'One' };
function App() {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  useLayoutEffect(() => { document.querySelector('#under').focus(); setOpen(true); }, []);
  return <>
    <button id="under" style={{ position: 'fixed', right: '3vw', top: '3vh', width: 100, height: 100 }} onClick={() => setCount(n => n + 1)}>Log book {count}</button>
    {open && <RewardsModal learner={learner} onClose={() => setOpen(false)} idleMs={0} />}
  </>;
}
createRoot(document.getElementById('root')).render(<App />);
