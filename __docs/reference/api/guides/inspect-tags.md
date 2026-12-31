---
id: guide.inspect-tags
audience: self-hoster
publication: withheld
operations: [nfc.household~read]
related: []
---
# Inspect household NFC tags

Use a disposable station with household NFC enabled and a single unassigned tag
`04cc` in the sample household. Reading its assignment leaves the tag unchanged.

## Choose a household

1. Sign in on the station and select the sample household. Open Admin.
2. In Access, have the household owner check your active membership and effective
   permissions. Use a designated admin or owner account with `admin.enter` and
   `nfc.household.read`. A custom role alone cannot supply administrator authority.
3. Use the station account session for the [tag requests](nfc.household~read).
   Leave household and device identifiers out of the request. Keep sign-in
   details on the station.

## Find the current assignment

1. Send the `read` request example without a UID. Compare the `listed` result
   with response example `list`. Find the row for `04cc` titled Unassigned.
2. Send request example `detail` with that UID. Check the UID in `admin` against
   the one you selected. In response example `detail`, the state is `unmapped`
   and the mapping is empty. Stop if the UID differs. Keep the returned `admin.revision` for this tag.

## Recover access

A **401** means you need to sign in again. Select the household again before
repeating the read. For **403**, check the household, omit identity overrides
and ask the owner to verify Admin entry, membership and read access. Try the
list again with the authorized account. A denied read changes no assignments.
