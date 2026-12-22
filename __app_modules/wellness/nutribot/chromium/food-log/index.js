// The station's own page saves it, as whoever is signed in there. No login is kept here.
export default {
  id: 'food',
  commands: [{
    code: 'f', label: 'Food log',
    run: (text, context) => context.open('/capture#' + new URLSearchParams({ to: 'food', text })),
  }],
};
