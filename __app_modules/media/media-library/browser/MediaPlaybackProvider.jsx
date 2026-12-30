import { ClientIdentityProvider } from "./identity/ClientIdentityProvider.jsx";
import { LocalSessionProvider } from "./session/LocalSessionProvider.jsx";
import { FleetProvider } from "./fleet/FleetProvider.jsx";
import { PeekProvider } from "./peek/PeekProvider.jsx";
import { CastTargetProvider } from "./cast/CastTargetProvider.jsx";
import { DispatchProvider } from "./cast/DispatchProvider.jsx";
import { UrlCommand } from "./externalControl/UrlCommand.jsx";
import { PhoneKeepsProvider } from "./cast/usePhoneKeeps.jsx";
import { PlaybackQualityProvider } from "./quality/PlaybackQualityProvider.jsx";

// Embedded surfaces own a transient queue. Only Media restores the household
// browser session, consumes URL commands and listens for incoming playback.
export function MediaPlaybackProvider({ children, embedded = false, activity }) {
  return (
    <ClientIdentityProvider>
      <PlaybackQualityProvider>
        <LocalSessionProvider embedded={embedded}>
          {activity}
          <FleetProvider>
            <PeekProvider>
              <CastTargetProvider>
                <DispatchProvider>
                  {!embedded && <UrlCommand />}
                  <PhoneKeepsProvider>{children}</PhoneKeepsProvider>
                </DispatchProvider>
              </CastTargetProvider>
            </PeekProvider>
          </FleetProvider>
        </LocalSessionProvider>
      </PlaybackQualityProvider>
    </ClientIdentityProvider>
  );
}
