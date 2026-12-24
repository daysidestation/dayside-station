import { StateMessage } from '../../lib/ui/states.jsx';

/** For a page that only works with scoped sign-in, on a station without it. No account could open it, so it is no refusal. */
export default function DetailedAccessOff({ detail, children }) {
  return <StateMessage title="Detailed access control is turned off" detail={detail}>{children}</StateMessage>;
}
