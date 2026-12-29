# Managing household access

For the household administrator. Open **Admin → Access**.

The Overview shows the access mode, what needs attention, recent changes and counts for the household.

**Warn** logs what the saved policy would refuse. Existing checks still decide access. A phone can still need a valid sign-in or pairing. Publishing a policy change in Warn changes future warnings. In **Off** the editors are disabled and policy warnings stop.

## See who can use something

Open **Actions**. Under **All**, search for **camera** and open **Watch the cameras and their recordings**. You can see which roles give that permission and which requests need it.

1. Choose a person under **Looking at**. For a particular phone, choose it under **Target** when available.
2. Read the saved policy’s answer. **Depends** means you need to check the limits shown, such as whose records are involved. For **Unknown**, use **Retry** when offered.
3. Choose **Pages** to check what opens in the browser or **APIs** to check a request the page makes. Open the request to see its main permission and any extra requirements.

A personal denial takes priority over a role. A phone may still have to prove its identity. In Warn, check **Warnings** for requests that passed the existing checks but would fail under the saved policy.

## Give someone a role

1. Open **People**, choose the person and select **Edit**.
2. Choose a role under **Give a role**. To give a role to several people together, open **People → Groups**.
3. Check the review for who gains or loses each permission.
4. Choose **Publish** to save the change.

The household list determines who is an owner, administrator or member. Give custom roles to adults who can sign in. Another administrator must handle your own assignments. For a role tied to one phone, use [Assignments](administration.md#assigning-a-role-to-one-phone) where available.

## Make a role

1. In **Actions**, choose **All roles** under **Looking at**. Choose **New role** beside the heading and name the role.
2. Choose **Parent roles** to inherit permissions. A custom parent passes on its permissions and patterns. A built-in parent passes on only its eligible ordinary defaults.
3. Tick individual actions to add them by name. A whole branch also includes future matching actions and can include sensitive ones. Clear the search before changing a whole branch.
4. Choose **Review**. Check the affected people and permissions before choosing **Publish**.
5. Give the role through **People** or **Groups**.

If you change a parent, every role that inherits from it picks up the change. A permission granted separately to the parent stays with that parent. Open an action and check **Roles that give it** to see where a permission came from.

## Allow or deny one thing for one person

Personal settings apply only to certain read-only money permissions. You can set them for another adult who can sign in.

On the person’s page, choose **Edit**. Open **Give a personal setting** and find the permission. Choose **Allow** or **Deny**, then review and publish. To change an existing setting, find the row marked **Personal**. Choose **Follow roles** to remove that setting, then review and publish.

## Take access away

Under **People**, open the person and choose **Edit**. Remove the role or choose **Leave group** if the group gave it. Leaving a group removes all roles it gave that person. Review the changes before publishing. Another role or personal allowance may still give the same permission.

In Warn, removal changes future warnings. Existing sign-in and route checks still decide requests.

To retire an unused custom role, open it in **Actions** and choose **Edit**, then **Retire this role**. If the button is disabled, the note beside it tells you who still has the role or which role inherits from it. Remove those assignments or parent links first. Review and publish the change.

## Check or undo a change

**History** lists each published revision, newest first. Choose an earlier one to go back to it. Going back is previewed and published like any other change.

## See what Enforce would refuse

Open **Warnings → What Enforce would refuse** to see requests that passed existing checks but would fail under the saved policy. Choose the last 24 hours, 3 days or 7 days. A person's page shows their own warnings. After you give someone a missing role, earlier warnings remain visible for the selected period.

For a request that actually failed, look under **Warnings → Not covered → Already refused by a route**. This counts observed HTTP responses of 400 or higher, including errors unrelated to access. A failed connection may never reach the station. A quiet warning log alone cannot tell you why a phone could not play something.

## After an update adds a feature

Find the new action in **Actions**. Owners and adult administrators get eligible household permissions through membership, subject to denials, proof and other checks. Owner-only actions stay with the owner. Members get the defaults declared for them.

A [pattern](permission-matrix.md) such as a whole service can include new actions. It cannot grant entry to Admin, access to someone else’s personal records or permissions reserved for devices. A single tick for a named action covers that action alone. Check the new action’s requirements and who holds it before editing a role.

## Limit what a person or screen shows

In **Actions**, open a custom role and choose **Edit → Content limits**. Check any limits inherited from parents. [Content limits](content-limits.md) such as a maximum rating are saved in Warn and apply under scoped enforcement. Warnings leave them out.
