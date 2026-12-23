import React from 'react';
import { PACKS } from '../../lib/theme/packs.mjs';
import { dsCssVars } from '../../lib/theme/tokens.mjs';
import { StateMessage } from '../../lib/ui/states.jsx';

const homeTokens = dsCssVars(PACKS.home);

/** Any address the station does not know. */
export default function NotFound() {
  return (
    <main style={homeTokens}>
      <StateMessage title="There is nothing at this address" detail="Check the link, or start from home.">
        <a href="/home">Go to Home</a>
      </StateMessage>
    </main>
  );
}
