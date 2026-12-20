# Hosting: we-volt.eu on GitLab

The site's address is **https://we-volt.eu/**. It is built and served from the
project **volt/we-volt** on **gitlab.cybermindnet.eu**, by that server's own
pipeline:

    git@gitlab.cybermindnet.eu:volt/we-volt.git

```
GitHub (this repository)                    gitlab.cybermindnet.eu (volt/we-volt)
  scheduled imports from the Parliament
  commit the records
  .github/workflows/pages.yml
     ├─ gitlab job ── copies the branch ──▶  the server's .gitlab-ci.yml builds
     │                                         an image (Dockerfile, ci/) and
     │                                         deploys it ─▶ https://we-volt.eu/
     └─ old github.io address: the full site until we-volt.eu answers,
        then a page that forwards every old link to the same page there
```

The records are collected on GitHub because that is where the scheduled imports
run. Every publish copies the repository to the GitLab project, and the server's
pipeline builds the site from it and deploys it.

Make changes to the site on GitHub: every file GitHub holds is GitHub's version
on GitLab after each copy, so a change made to one of them only on GitLab is
replaced. What belongs to the server stays the server's, and every copy carries
it over unchanged:

- `.gitlab-ci.yml`, the pipeline that builds and deploys we-volt.eu. GitHub
  keeps none. From 14 November it had one too (a GitLab Pages job): the
  server's sync, which merged GitHub's branch, last ran that day, most likely
  stopped by the two files of the same name, and the first copies of
  20 December put GitHub's over the server's until it was given back.
- Files GitHub has never had: `Dockerfile`, `ci/`, `deploy/`, the search
  engines' verification files, `scripts/fetch-votemap.mjs`.

`data/reference/votemap.json` is kept here empty. The server's build fills it
with Votemap's article for each vote (`scripts/fetch-votemap.mjs`); anywhere
else a vote simply shows no such link.

## Setting it up, once

### 1. Let GitHub write to the project

The project is already filled in (`pages.yml`). What GitHub needs is permission
to push to it — one secret, in this repository's **Settings → Secrets and
variables → Actions → New repository secret**. Either:

- **`GITLAB_DEPLOY_KEY`** — recommended, because it never expires. Make an SSH
  key pair on any computer:

      ssh-keygen -t ed25519 -N "" -C we-volt-copy -f we-volt-copy

  In GitLab, open the project, **Settings → Repository → Deploy keys → Add new
  key**, paste the contents of `we-volt-copy.pub`, and tick **Grant write
  permissions to this key**. On GitHub, paste the contents of `we-volt-copy`
  (the file without `.pub`) as the secret. Then delete both files.

- **`GITLAB_TOKEN`** — simpler, but it expires. In the project, **Settings →
  Access tokens → Add new token**, role *Maintainer*, scope `write_repository`.
  GitLab caps how long a token lives (a year, unless the server's administrator
  set otherwise) and e-mails before it runs out: put a new one in the secret.

Then run **Actions → Publish → Run workflow**. The `gitlab` job copies the
repository, and the project's pipeline (Build → Pipelines) builds and publishes
the site.

### 2. Things on the GitLab side

- Force push is not needed. If the project has commits of its own — a README
  GitLab created, merges an earlier sync made — each copy is stacked on top of
  them as a merge that keeps exactly GitHub's files, so GitLab takes it as an
  ordinary push. Maintainers only need to be allowed to push to `main`
  (Settings → Repository → Protected branches), which is GitLab's default.
- The server has no GitLab Pages. The site is deployed by the server's own
  pipeline, which its administrator looks after.
- The token the copy uses expires (Settings → Access tokens shows when). GitLab
  e-mails before it does: rotate it there and put the new one in the
  `GITLAB_TOKEN` secret here.

## The old address

Every publish on GitHub first asks whether https://we-volt.eu/ answers with the
site — its front page and its vote records — and whether those records are up to
date, no more than a week behind the repository's (`where` job in `pages.yml`).
Until both are true, the old github.io address keeps serving the full site, so
nothing goes dark during the move, and a GitLab copy that stops updating is not
where anyone gets sent: the run shows a warning instead. From the first publish
where both hold, the old address serves only a page that forwards each link to
the same place on we-volt.eu — `/We-Volt/v/196157/` to
`https://we-volt.eu/v/196157/` — so votes shared before the move still open.
Nothing needs switching by hand.

The pages name `https://we-volt.eu/` as their address (`canonical`, `og:url`, the
preview pictures, the sitemap), so search engines and link previews already
treat it as the site.
