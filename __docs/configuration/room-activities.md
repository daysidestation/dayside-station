# Shared activity enrollment

The scoped installation accepts a room activity only on the dedicated TLS station origin. Enroll each station with both `room.view` and `activity.record` resource grants for each permitted app (`piano`, `school` or `fitness`). Use resource type `app`. The station must send its station cookie and same-origin Origin header.

Configure the following household data at `auth/room-activities.yml` for the host and every participating home. Omitting an app disables it. An empty gates list explicitly permits that activity without additional State Gates checks. Replace the example gate with an installed gate. A person gate requires an identified participant.

```yaml
piano:
  gates: []
school:
  gates: []
fitness:
  rewards: false
  gates:
    - gateId: hours
      subjectKind: person
      waivable: false
```

For personal credit, add the home reader's Ed25519 public key as a PEM string in the top-level `readerKey` field. Keep the signing key exclusively on the trusted reader. The reader authenticates each participant independently and signs the exact UTF-8 JSON payload. Include `purpose` equal to `dayside.activity`, the current registry `revision`, `hostId`, `stationId`, `activityId`, `participantId`, a unique `eventId`, `expiresAt` in epoch milliseconds within 60 seconds, and `proof`. A normal tap uses `card`. Only a reader that independently verified the participant may sign `verified`. Fitness may include a measured `heartRate`. Only verified evidence and an explicit home `rewards: true` can mark reward eligibility.

POST `/api/v1/{app}/activity/seat` with a JSON object containing the payload string and its base64url `signature`, or an empty JSON object for a guest. POST the returned `seatId` and the same `eventId` to `/api/v1/{app}/activity`. Guests supply a fresh event ID. Retry an interrupted request with the same pair before the seat expires. The group receipt and the personal receipt commit together, so an interrupted request leaves neither. A restart invalidates outstanding seats. Group receipts from before this rule that have no personal receipt are left as they are; nobody is inferred from them. Receipts persist in the installation's private `system/auth/activities/receipts.sqlite` database.
