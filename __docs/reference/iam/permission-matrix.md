# Permission matrix

[Identity and access management](README.md) · [Deployment settings](api-contracts.md) · [Household policy](administration.md)

A service administrator selects a **row** of eligible actions, such as `nfc.*`. A synthetic observer selects the **read column** across services, written `*.read`. These labels describe selections. The runtime evaluates structured metadata and the verified target. Household roles cannot use the synthetic observer selector.

## Installed declarations

The [IAM](../../../__capabilities/iam/api.contract.yml) and [NFC](../../../__capabilities/device-dispatch/api.contract.yml) manifests declare these permissions. Availability depends on [startup selection](api-contracts.md#deployment-settings). A default role supplies only the grant portion of a decision.

| Service | Action | Effects | Default roles | Additional boundary |
| --- | --- | --- | --- | --- |
| IAM | `admin.enter` | Read | Admin, owner | Adult administrator, session and app target |
| NFC | `nfc.tags.read` | Read | Admin, owner | Controls disclosure of tag details |
| NFC | `nfc.tags.map` | Write | Admin, owner | Verified device and eligible administrator |
| NFC | `nfc.tags.remove` | Write | Admin, owner | Verified device and eligible administrator |
| NFC | `nfc.taps.submit` | Write, execute | Member, admin, owner | Verified device and owner, including tap proof |
| OTP | `otp.cards.enroll` | Provision | None | [Enrolled administrator phone](../state-gates/otp-credentials.md#card-enrollment), explicit grants and a fresh biometric signature |
| Tablet | `tablet.escape.request` | Write | None | [Dedicated tablet credential](devices.md#tablet-escape), explicit device and owner grants, parent code or phone approval |

Map and remove share an HTTP endpoint. The selected command determines the permission. A successful map does not grant permission to inspect the assignment. Tap submission can record data and trigger an effect, so neither a read-only nor a write-only selection covers it. A read grant alone cannot submit a tap.

## Household inheritance

| Selection | Stored representation | What happens when an owner adds an action |
| --- | --- | --- |
| Built-in owner, admin or member | Verified household membership | Gains reviewed defaults for that role |
| Fixed custom role, such as teacher | Explicit action IDs in `direct` | Keeps its fixed list |
| Inherited role | Role IDs in `parents` | Follows eligible changes in its ancestors |
| Scoped service administrator, such as `nfc.*` | Service selector with all ordinary effects | Gains eligible administrator defaults for that service when future inclusion is enabled |
| Scoped reader, such as `nfc.read` | Service selector with only the read effect | Gains only eligible pure reads for that service when future inclusion is enabled |
| Device or service credential | Fixed grants and assigned targets | Requires independently authorized credential scope |

For example, a custom role can include this entry in its `selectors` array.

```yaml
serviceId: nfc
effects: [read]
includeFuture: true
```

For all eligible NFC effects, use `effects: "*"`. For a frozen selection, store the reviewed IDs in `direct` and leave future inclusion off. Bind the role to a subject and optional resource on the assignment. A role assigned for one phone cannot extend that assignment to another phone.

The [role evaluator](../../../__capabilities/iam/server/domain/roleGrants.mjs) checks each selector independently. Combining NFC read on phone A with NFC administration on phone B never grants write on A. An action must match every declared effect. Automatic service expansion requires ordinary, delegable, non-sensitive household actions with the admin default. Authority-restricted actions such as `admin.enter` cannot be acquired through a custom service wildcard.

The server still checks scope, current membership, caller kind, resource, denials, proof and device eligibility. For enrolled NFC dispatch, check both the device and its assigned owner. See [device authentication](devices.md) and [policy administration](administration.md).

## Proposed synthetic harness roles

These names are reserved and rejected by household role policy. The following matrix describes the planned isolated harness. It grants no access on a deployed household or public demo.

| Role | Selection | Intended authority within one synthetic run |
| --- | --- | --- |
| `oculusDei` | `*.read` | Inspect pure reads, including fixture state, logs and metrics |
| `spiritusDei` | `*.write` | Change fixture data |
| `manusDei` | `*.execute` | Invoke registered functions and jobs with external effects captured |
| `incarnatioDei` | `*.impersonate` | Assume a test persona |
| `angelusDei` | `*.inject` | Inject synthetic events and messages |
| `tempusDei` | `*.clock` | Control the simulated clock |
| `verbumDei` | `*.provision` | Request fixture lifecycle operations through the runner |
| `opusDei` | Explicit union | Combine only the seven capabilities above |

Require a verified isolated run, separate keys, expiry, revocation, captured outbound effects and an audit trail identifying the capability used. Persona changes must preserve ordinary access checks. A new effect category requires its own review before joining the union.
