export function launchFeedback(result, name) {
  switch (result?.status) {
    case 'launched': return result.observedInFront === true ? `Zoom opened on ${name}` : `Launch sent to ${name}`;
    case 'conflict': return 'This request was already used for a different invitation.';
    case 'busy': return `${name} is busy`;
    case 'invalid': return 'This Zoom link is invalid';
    case 'not_installed': return `Zoom isn’t installed on ${name}`;
    case 'unavailable':
    case 'unsupported': return `Zoom is unavailable on ${name}`;
    case 'forbidden':
    case 'not_allowed': return `You can’t open Zoom on ${name}`;
    case 'refused': return `${name} refused the Zoom launch`;
    default: return 'Couldn’t confirm Zoom opened';
  }
}
