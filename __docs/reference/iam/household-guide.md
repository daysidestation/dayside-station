# Managing household access

For the household administrator. Open **Admin → Access**.

The Overview shows the access mode, what needs attention, recent changes and counts for the household.

**Warn** logs what the saved policy would refuse. Existing checks still decide access. A phone can still need a valid sign-in or pairing. Publishing a policy change in Warn changes future warnings. In **Off** the editors are disabled and policy warnings stop.

## See who can use something

Type its name in the search: an API, a page, a permission, a role, a person, a screen or a service. Or choose a count to browse that kind.

- An API or a page shows the permission it needs and everyone who can use it.
- A permission shows what needs it, the roles that give it and who holds it.
- A person shows their roles, their personal settings and what they can do, service by service.
- A shared screen shows the areas it was paired with. A background service shows its list of calls.

Every name on a page is a link to that thing's own page.

## Give someone a role

1. Open the person's page.
2. Choose a role under **Give a role**.
3. Read the summary: what changes, and who gains or loses which permission.
4. Choose **Publish**.

The built-in owner, admin and member roles follow the member list and are not given here. Nobody changes their own access.

## Make a role

1. Choose **New role** and name it for what the person does, such as "Babysitter".
2. Choose **Parent roles** if it should start with everything another role has.
3. Tick the permissions this role adds.
4. Read the summary, then choose **Publish**.
5. Open a person's page and give them the role.

Administrators and owners receive ordinary household features on their own. Money, health, children's records, cameras, location and approvals never arrive that way. Name them in a role to grant them.

## Allow or deny one thing for one person

On the person's page, under **Personal allow and deny**, choose **Allow**, **Deny** or **Follow roles** for a permission. This exists for the money permissions that are plain reads. Everything else is given through roles.

## Take access away

On the person's page, remove the role, or choose **Leave group** where a group gave it. It applies to the next request, including on devices that are already signed in. A role nobody holds can be retired on the role's own page.

## Check or undo a change

**History** lists each published revision, newest first. Choose an earlier one to go back to it. Going back is previewed and published like any other change.

## See what Enforce would refuse

Open **Warnings → What Enforce would refuse** to see requests that passed existing checks but would fail under the saved policy. Choose the last 24 hours, 3 days or 7 days. A person's page shows their own warnings. After you give someone a missing role, earlier warnings remain visible for the selected period.

For a request that actually failed, look under **Warnings → Not covered → Already refused by a route**. This counts observed HTTP responses of 400 or higher, including errors unrelated to access. A failed connection may never reach the station. A quiet warning log alone cannot tell you why a phone could not play something.

## After an update adds a feature

Administrators have it. Other roles do not, unless the role holds a pattern that covers it, such as the whole service. Find the feature in the search and add its permission to a role.

## Limit what a person or screen shows

[Content limits](content-limits.md) on a role (a highest rating, tags that are always hidden) apply where the household uses scoped access, and are edited in the role editors at `/admin/household/access` there. The Access view keeps a role's limits as they are when it saves the role.
