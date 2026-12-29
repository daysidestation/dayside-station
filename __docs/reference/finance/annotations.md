# Finance annotations: memos and transaction pairs

Memos and transaction pairs are notes the household writes by hand. They cannot be fetched again from the bank feed, so
the store treats them more carefully than fetched data.

## Files

Both live in the household finance folder.

| File | Shape |
|---|---|
| `transaction.memos.yml` | A map from transaction ID to a memo. A memo is text, an empty value, or an object with `memo` and/or `effectiveDate`. |
| `transaction.pairs.yml` | A list of objects, each with `debit`, `credit` and an optional `desc`. |

## Write rule

Saving one memo or one pair rewrites the whole file, so the store reads the file strictly first.

- A file that is not there is the only case that starts a new one.
- A file that is there but cannot be read, is not valid YAML or holds another shape stops the save. The file keeps its
  bytes, its permissions and its modification time. The API answers with a server error, not `ok`.
- Removing a pair that is not stored, or adding one that already is, writes nothing.

Reads for display stay forgiving: an unreadable file shows as no memos. Do not use those readers before a write.

## Recovery

When a save is refused, the log names the file and the reason.

1. Copy the file aside before touching it.
2. Open it and fix the YAML by hand, or restore the last good copy from the data folder's version history.
3. Check the shape against the table above.
4. Save a memo again.

Never delete the file to "reset" it: the next save would start an empty one and the old notes would be gone.
