# Releasing the Knowledge Base

- Preserve the existing Git history. For each delivered version, add a commit and a new annotated version tag. Push the identical commit and tag to both GitHub repositories with the respective verified account: `anabizadehbhj/payeghah-danesh` (`origin`) and `AmirhoseinNabizadeh/payeghah-danesh` (`mirror`).
- Keep previously published tags and releases available. Never move a release tag, replace its assets, or force-push history.
- Run `node --test` before tagging. Verify both remote tag refs and the public tag downloads after publishing. Keep hosting credentials, deployment state, media uploads, and article databases out of Git.
