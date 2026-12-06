# Releasing the Knowledge Base

- Preserve the existing Git history. For each delivered version, add a commit and a new annotated version tag, and push both to GitHub.
- Keep previously published tags and releases available. Never move a release tag, replace its assets, or force-push history.
- Run `node --test` before tagging. Keep hosting credentials, deployment state, and article databases out of Git.
