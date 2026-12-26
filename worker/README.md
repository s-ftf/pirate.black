# Blog and Pirate Documents submissions

The [editor](../blog/write.html) uses one Cloudflare Worker for GitHub OAuth, signature verification and proposals. Each contributor signs in to open a pull request in their own name. Both collections share Turnstile, the renderer and the submission service. It never merges changes. The [Pages workflow](../.github/workflows/pages.yml) runs tests on pull requests and rebuilds the live site from `main`. The [Worker workflow](../.github/workflows/deploy-worker.yml) deploys submission code separately.

## Enable public submissions

1. The **pirate-black-blog** Worker in [Cloudflare Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) serves `https://pirate-black-blog.sftf-echo.workers.dev/api/submit`. Keep its `workers.dev` address enabled. If the address changes, update both `submission_url` in [the site settings](../_config.yml) and the GitHub OAuth callback below. The site itself stays on GitHub Pages.
2. The **Pirate Black submissions** Turnstile widget uses Managed mode for `s-ftf.github.io`, with pre-clearance off. Its public key is `turnstile_site_key` in the site settings. Store its matching private key as the **TURNSTILE_SECRET** secret in this Worker only. The Worker [validates each token](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) against the site hostname and the action `blog`.
3. Register a [GitHub OAuth App](https://github.com/settings/applications/new) with the site homepage and the callback URL `https://pirate-black-blog.sftf-echo.workers.dev/api/auth/callback` (substitute the actual Worker host). Keep device flow off. Set **GITHUB_CLIENT_ID** and **GITHUB_CLIENT_SECRET** in the Worker’s secrets. Generate **SESSION_SECRET** with `openssl rand -hex 32` and store the 64 hex characters as a separate Worker secret. Rotating this invalidates all outstanding sessions. No maintainer access token is used. Remove any obsolete bot token from the Worker.
4. Create a Cloudflare API token with [Editor access scoped to this Worker](https://developers.cloudflare.com/workers/authorization/workers/). Save it and the account ID as **CLOUDFLARE_API_TOKEN** and **CLOUDFLARE_ACCOUNT_ID** in [GitHub Actions repository secrets](https://github.com/s-ftf/pirate.black/settings/secrets/actions). The Worker workflow does a dry run if either is missing. Keep all secret values out of the site configuration and browser.
5. Use **GitHub Actions** as the [Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages). After the workflows reach `main`, check the Pages deployment and [Deploy blog submission Worker](https://github.com/s-ftf/pirate.black/actions/workflows/deploy-worker.yml). Run the latter manually on `main` if you added the secrets after merging. Future changes to Worker code trigger deployment automatically.

Both [wrangler.jsonc](wrangler.jsonc) and [the Jekyll configuration](../_config.yml) must point to the same repository and site, including its base path. The Worker accepts the configured origin. Its [rate limit](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) is approximately five attempts per minute per IP per Cloudflare location. Choose an unused namespace ID if `77102` is taken in your account.

## Identity and permissions

- The [OAuth flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) uses PKCE, an HTTP-only state cookie and a temporary callback ticket. The browser keeps the encrypted 30-minute bearer in memory. Sign-out revokes the GitHub token. Closing the tab discards the local session without revoking GitHub’s grant. Avoid logging authorization headers, callback URLs and request bodies.
- The app requests [public_repo](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps), which grants broad access to public repositories. For new submissions the Worker targets the configured project and the authenticated contributor’s same-name fork of that project. Maintainer edits target the source branch of the selected pull request. Contributors can always use a direct GitHub PR without authorizing the app.
- For each request the service looks up the GitHub account again. New pages use its login and numeric ID. Edits retain the original credit from the source on the base branch. Request fields cannot set someone else’s byline. The account avatar is loaded from GitHub on published pages.
- Optional detached GPG proofs use [OpenPGP.js](https://openpgpjs.org/) against [the account’s public keys](https://docs.github.com/en/rest/users/gpg-keys). An authenticated `POST /api/prepare` returns exact source bytes without writing to GitHub. Only `POST /api/submit` writes, after a valid Turnstile response. A signature lives under `assets/proofs/<section>/<id>/<sha256>.asc`. The build serves a matching source copy as `.txt` and links the proof only for identical source. See the [signing and verification guide](../blog/contributing.html). A PR can be amended after submission, so verify any claimed proof against the final source before merging.

## Manage Pirate Documents

The [wiki registry](../_data/wiki.json) lists wallets and collections, with one level of subcollections. Each document belongs to one collection through `entries` or to a wallet through its filename. The editor can propose moving a collection entry without changing its URL. A wallet’s three guides can be edited in place but cannot be moved or deleted individually while that wallet is listed.

[Manage wiki](../documents/manage.html) previews up to 20 ordered changes per pull request, one per wallet or collection. On submission, the [Worker](wiki.mjs) checks that GitHub reports `write` or `admin` permission for the signed-in account on the configured repository. It checks the registry revision against the base branch, replays the [actions](../assets/js/wiki-model.mjs) and opens a PR from a `wiki/` branch in that repository. Reload and review the plan again if the registry changed.

- Adding a wallet puts it first and creates three starter documents for installation, usage and troubleshooting. After merging, use **Edit document** on each to write the guide.
- Renaming a wallet or collection preserves its slug and document URLs.
- Removing a wallet or nonempty collection moves its entries to another collection you select. Subcollections become top-level collections. Keep at least one collection.

## Preview a proposal

The Worker adds a **Preview changes** link to each new pull request. The [review page](../review/index.html) looks up the contributor's branch in the configured public repository. For older submissions, open `/review/?pr=123` with the pull request number. No sign-in or preview deployment is needed.

The [preview](../assets/js/review.js) reads the PR and its file list from the public GitHub API. It loads the article, images and wiki registry from the same head commit, including for forks. Reload to see later commits. A move keeps its document ID in the link because the diff can contain just the registry. Wiki management proposals show the resulting collections and wallet guides. A deletion links to the published document and shows the proposed library.

The page uses the published site's styles and scripts. The [reader](../assets/js/story-reader.js) accepts the editor's source format and checks that the shared renderer reproduces the body before displaying it. It never runs code from the proposed branch. Review all file changes on GitHub, including any changes to templates or scripts. If the public API rate limit is reached or the submitted markup is unsupported, use **View changed files** or open the PR directly.

## Edit an article submission

From **Review submissions**, choose **Preview**, then **Edit submission**. The editor supports open `blog/` proposals against the configured base branch that add or modify a single article, optionally adding its own images and signatures. Forks require [permission from the author](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/allowing-changes-to-a-pull-request-branch-created-from-a-fork). The app leaves this setting to the author.

For `action: "amend"`, the Worker verifies repository write access and reads the branch, files and commit from GitHub. `/api/prepare` loads the submitted source or prepares revised bytes for signing. `/api/submit` checks access again and uses [createCommitOnBranch](https://docs.github.com/en/graphql/reference/commits#createcommitonbranch) with the reviewed commit as `expectedHeadOid`. If the branch has moved, copy your edits and reopen the latest preview. A successful save adds a commit as the maintainer and leaves the PR open for review. A previous signature only covers the earlier version.

## Verify and review

Check the endpoint without writing to GitHub. Expect HTTP 204 and the Pages origin in the CORS response.

```sh
curl -i -X OPTIONS https://pirate-black-blog.sftf-echo.workers.dev/api/submit \
  -H 'Origin: https://s-ftf.github.io' -H 'Access-Control-Request-Method: POST'
```

For a live test, submit a clearly labeled article containing only public test material. Check the PR for the article and its images. Try **Edit article** on a published post. Check that only the intended text or images changed. Close test PRs without merging. The [local tests](../README.md#run-locally) simulate these submissions without opening real PRs.

Treat every proposal as untrusted. Check the byline, sources, links, images, rights and privacy before merging. Check the final PR author and GitHub profile against the proposed metadata. Require maintainer approval and passing checks on `main`, dismiss stale approvals on new commits and review changes to the deployment workflows, Worker and [shared renderer](../assets/js/article.mjs) carefully.

## Content format

- Articles are [Jekyll HTML posts](https://jekyllrb.com/docs/posts/) under `_posts/YYYY-MM-DD-slug.html`. A new post uses the submission date in UTC. Edits retain the original filename, URL and date, including when the title changes. Keep the front matter and HTML within the editor's [supported format](../assets/js/article.mjs) for future edits. The editor reads the published post directly.
- Pirate Documents is a [Jekyll collection](https://jekyllrb.com/docs/collections/) under `_documents/<slug>.html`. Use the same markup and JSON-compatible metadata as posts with `layout: document`. The upstream adaptations cite [PirateNetwork/pirate-docs](https://github.com/PirateNetwork/pirate-docs) and retain its [license](../documents/pirate-docs-LICENSE.txt). A document deletion proposal removes the selected revision and its registry entry. Check incoming links before merging.
- The Worker builds HTML from Quill operations. Only validated document links and local image paths produce Liquid tags. The browser resizes JPEG, PNG and WebP files up to 10 MB to still WebP images at most 1920 pixels per side. Each proposal can upload up to eight new images including the cover, at most 768 KiB each. Edits can reuse up to 200 existing inline images and the existing cover. The full JSON request including encoded images must fit in 4 MiB.
- [Imported WordPress posts](wordpress.md) keep their original undated URLs. The editor supports linked pictures, captions, headings, dividers, plain-text tables and timestamped YouTube links. It also preserves existing custom emoji. Use the toolbar to add a block and select the block to edit it.
- Article pages and editor previews show cached YouTube thumbnails. The publishing workflow runs `node worker/cache-youtube.mjs` before Jekyll to fetch missing JPEGs from YouTube. You can also run that command before building locally. New videos without cached images appear as links until a thumbnail is available. Readers only contact YouTube when they follow a link.
- New images live in `assets/img/blog/YYYY-MM-DD-slug/` or `assets/img/documents/slug/`. Unchanged images stay in place. Removing a reference leaves the original file in Git. Never upload material that must remain private.
- A [Jekyll hook](../_plugins/post_revision.rb) records each source file's Git blob ID. If the version on `main` differs, copy your changes, wait for Pages to rebuild, reload and discard the stale draft before reapplying them. Unrelated commits do not invalidate drafts.
- Identical submissions return the existing open PR. The Worker creates a new `blog/`, `documents/` or `wiki/` branch for each distinct proposal. It never force-pushes or deletes branches. If PR creation fails after branch creation, retry first. A maintainer can inspect leftover branches on GitHub.

The submission flow and WebP checks are adapted from ARRRmada under its [MIT license](ARRRmada-LICENSE.txt).
