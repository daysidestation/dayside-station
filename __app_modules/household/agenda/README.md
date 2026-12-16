# Agenda module

Agenda owns recurring household series. A series is one file (`agenda-series/v3`: its items, sections, standing
people and meeting day) and a file per meeting date that has something of its own (`agenda-occurrence/v1`). The
server applies the planner's series commands, keeps a journal, closes passed meetings and computes, on every read,
the list each screen plays per meeting date.

- `portable/`: meeting dates, changing the meeting day, row presence, the table resolver and the planner's
  commands, shared by server and browser.
- `server/`: the series and date-file model, the planner's reads, the computed lists, the background job and
  housekeeping, the admin API, the screen content adapter and the participant launch provider.
- `browser/admin/`: the Agendas index (series cards, "New Agenda"), the planner (the shared Lists table with
  date columns), its durable outbox and the series picture. `browser/` also holds the TV menu host.
- `cli/agenda.cli.mjs`: `series archive|purge` and `guests purge`, through the installed server.

See the [household Agenda reference](../../../__docs/reference/household/agenda.md) and the
[participant launch contract](../../../__docs/reference/content/participant-launch.md).
