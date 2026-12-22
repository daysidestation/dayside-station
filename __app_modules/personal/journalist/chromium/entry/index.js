// The station's own page saves it, as whoever is signed in there. No login is kept here.
export default {
  id: 'journal',
  commands: [{
    code: 'j', label: 'Journal entry',
    run: (text, context) => context.open('/capture#' + new URLSearchParams({ to: 'journal', text })),
  }],
};
