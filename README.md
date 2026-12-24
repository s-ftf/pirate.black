# pirate.black

An open-source static website for the Pirate Chain community. Jekyll builds the [community blog](https://s-ftf.github.io/pirate.black/blog/), [Pirate Documents](https://s-ftf.github.io/pirate.black/documents/), feed and sitemap and displays the three newest posts on the homepage. The vARRR page is plain HTML, CSS and JavaScript.

**Website:** [s-ftf.github.io/pirate.black](https://s-ftf.github.io/pirate.black/)

## Contribute to the blog and Pirate Documents

Use [Write an article](https://s-ftf.github.io/pirate.black/blog/write.html) or choose **Edit article** on a post. The editor saves drafts on this device. Attach a cover or use the toolbar to insert images, tables and YouTube links into the article. Select an image to edit its description, caption or link, replace it or remove it.

[Pirate Documents](https://s-ftf.github.io/pirate.black/documents/) uses the same editor. Open a collection and choose **New entry**, or use **Edit document** on an existing page. Collection entries also offer **Propose deletion**. Wallet guides stay together while their wallet is listed.

Preview your changes, sign in with GitHub, optionally [sign the source with GPG](blog/contributing.html), complete Turnstile and choose **Open pull request**. The editor uses your GitHub identity and public fork. No project membership is required. Save the public PR link to follow the discussion. A maintainer reviews the proposal and merges accepted changes. GitHub Actions publishes the rebuilt site from `main`.

Choose **Preview changes** in an editor pull request or [enter its number](https://s-ftf.github.io/pirate.black/review/) to read the proposed page. Review the changed files and leave feedback on GitHub.

Maintainers with repository write access can use [Manage wiki](https://s-ftf.github.io/pirate.black/documents/manage/) to update wallets, collections and subcollections in the [wiki registry](_data/wiki.json) by pull request. Adding a wallet puts it first and creates installation, usage and troubleshooting pages. After the merge, anyone can edit those pages to write the guides.

The library includes technical references adapted from [PirateNetwork/pirate-docs](https://github.com/PirateNetwork/pirate-docs). The [documentation license](documents/pirate-docs-LICENSE.txt) and [Stashi screenshot license](documents/stashi-LICENSE.txt) are included with the site.

[Submission service setup and maintenance](worker/README.md) · [WordPress migration and image recovery](worker/wordpress.md) · [Medium archive](worker/medium.md) · [Atom feed](https://s-ftf.github.io/pirate.black/feed.xml)

## Run locally

Use Ruby 3.4 and Bundler. Run these commands from the project folder.

```sh
bundle install
bundle exec jekyll serve
```

Open the [local site](http://127.0.0.1:4000/pirate.black/) or [editor](http://127.0.0.1:4000/pirate.black/blog/write.html). Local previews let you write, edit and preview without submitting. Edit the source files and leave generated files in `_site/` alone.

To run the checks, use Node.js 24, Python with Pillow and Chrome or Chromium. The browser check simulates external services and builds a temporary site.

```sh
npm ci --prefix worker --ignore-scripts
node --test worker/*.test.mjs
python3 worker/check-images.py
bundle exec jekyll build --strict_front_matter
bundle exec ruby worker/check-site.rb
npm install --no-save --no-package-lock --ignore-scripts playwright-core@1.62.1
CHROME_PATH="$(command -v chromium || command -v google-chrome)" node worker/check-editor.cjs
```

The editor uses [Quill 2.0.3](https://quilljs.com/docs/delta) served from [assets/vendor/quill](assets/vendor/quill). Its JavaScript, Snow theme and license files come from the `quill@2.0.3` npm package.

## External APIs

In my opinion, this site is not suitable, as it is now, for use as the official Pirate Chain website. Like most static sites, it consumes external APIs for YouTube videos, GitHub releases, and network statistics, and links to external blockchain explorers. Some of those API sources are unofficial and should be treated as untrusted.

It can be used as is, but before this site is used as the official website, I would suggest removing the parts that depend on those sources or replace their endpoints from an official server, like explorer stats server for example.

See [API_EXAMPLES.json](API_EXAMPLES.json) for the current requests and minimum response examples. Endpoints are configured in [assets/js/config.js](assets/js/config.js).
