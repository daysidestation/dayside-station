# Write a guide for a self-hoster

Start with what the reader wants to do and how they will know it worked. Name the installation feature, caller, household and permission they need. Show where to check each in Admin. Distinguish a shipped default from a grant that applies to this caller now. Use the words on the screen.

Give one action per step. Explain what changes before asking the reader to send a request. Show the observable result and how to check it. For each likely refusal, explain what stayed unchanged, what the reader can fix and when to stop. For example, after a revision conflict, read the current assignment and compare it with the intended change before retrying.

## Register the journey

Keep contributor material in [the API reference](../README.md). Put reviewed journeys in a `guides` directory beside the API reference README. Add each file to `guides` in the [manifest](../../../../__contracts/api.manifest.yml) with its stable `id` and repository-relative `path`. Point the published operation's `documentation.guide` at that ID. A guide can also be reached through another guide's `related` list. Keep those links acyclic.

Start each Markdown file with YAML between lines containing `---`. This synthetic example illustrates the fields.

```yaml
id: guide.inspect-record
audience: self-hoster
publication: published
operations: [sample.records~read]
related: []
```

Use lowercase words separated by hyphens for filenames and the suffix of a `guide.` ID. Keep IDs when titles change. List exact contract keys, including variants. Link to a declared operation as `[Read](sample.records~read)` or a related guide as `[Setup](guide.setup#choose-a-household)`. Use unique plain headings made of letters, digits and spaces. Lowercase the words and join them with hyphens for fragments. Keep links inline. Omit HTML, images and external links.

For owner-specific detail, link to `[Revision](api.docs/revisions.md#fresh-revision)`. Put the file under the contract owner's directory. Use the same front matter with a `note.` ID, an empty related list and only operations from that owner listed in the referring guide. Give the note a matching heading and keep it free of links. The resolver inserts the note into the journey. Review the combined headings for duplicates.

Run the [playbook checks](../../../runbooks/api-contract-playbook.md#check-contributor-links-and-examples). The [resolver](../../../../scripts/access/docs/guides.mjs) checks tracked paths and expands related guides and operation dependencies. Use `affectedGuides(guides, operationId)` to find journeys to retest after a change.

## Describe a shared route

Use constrained `oneOf` request branches with a required selector and a single value per branch. Give each response explicit `x-variants` ownership, for example `[map, remove]` for a conflict shared by two writes. Keep examples tied to the selector that accepts them. Check the published projection with one sibling withheld. Verify its fields, examples and links disappear.

The installed catalog checks the shared request selector at the top level. Repeat only its required name and enum there, in branch order. For a status that never applies to one selector, name it in `x-excluded-variants` on that response. For example, a stale write conflict excludes `read`. To narrow a shared success response, put a complete replacement description and content under `x-variant-responses` keyed by its owning variant. Use YAML aliases to reuse the actual wire schema. Other owners receive the base response. Keep the same HTTP block on all variants.

## Test examples on disposable data

Reference examples by contract ID. Record the source revision and test that verifies each one. Use invented names, identifiers and content that exist in the disposable fixture. Never paste credentials, household records, policy dumps or request traces. Start with an empty household, install the synthetic records and run the steps as a limited caller and an authorized caller. Verify success, denial without side effects and recovery. Record the observed result privately. Treat missing evidence as open.
