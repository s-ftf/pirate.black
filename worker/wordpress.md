# WordPress archive

The [Pirate Chain blog](https://piratechain.com/blog/) listed 113 articles across 12 pages at migration, from December 18, 2018 through October 1, 2026. These are a one-time import of the public articles with permission to migrate their text and images. Author credits and historical links are retained. No WordPress credentials or running WordPress service are needed to read or edit the posts.

## How it works

- The [archive map](../_data/wordpress.json) pairs each dated Jekyll filename with its original article address. Jekyll publishes these posts at `/blog/<slug>/` under the configured base path. The filename preserves the original calendar date and identifies the source and image folder for edits. Keep the map entry when editing a title.
- The import converted the article bodies to the same structured operations that the browser editor submits and used [the Worker renderer](post.mjs) to create the posts. The required plain-text introduction lives in `description`. Cards, link previews and the Atom feed use it too. The body starts after the introduction. A cover that also appears in the body is shown only once.
- The import normalized whitespace and heading levels, expanded FAQs, converted text bullets to lists, and preserved all seven tables. The page generates a table of contents for four or more headings. Social posts, external pages and video players open as links, so readers can choose whether to contact third parties. The 167 YouTube links from embedded players preserve the supplied start times.
- 685 local WebP files provide all 113 covers and 639 inline image placements, including repeated images and 72 inline custom emoji. Three other emoji are Unicode characters. The three animated GIF originals retain their frames as animated WebPs. Matching WordPress copies restored the Gate.io and three PorcFest images from the July 2021 issue and a Telegram image originally requested at a smaller size.
- The April 2020 update contained a malformed link to `staking.ethofs.com%20marketplace`. The visible text remains. Historical third-party links may have changed since publication.

[The site checks](check-site.rb) validate every post against the built archive, dated metadata, image files, edit links, canonical addresses and sitemap. [The browser check](check-editor.cjs) opens each imported article, simulates a submission and compares the regenerated source byte for byte. [The image check](check-images.py) decodes every frame and verifies each filename against the file contents.

## Restored images

Every source image is accounted for. Seven expired Discord attachments were recovered from archived copies of the exact image URLs. For two missing full-size WordPress files, the original article's responsive image list supplied working copies of [the I2P fundraising graphic](https://piratechain.com/wp-content/uploads/Fundraising-768x576.webp) and [the AtomicDEX illustration](https://piratechain.com/wp-content/uploads/atomicDEX-768x382.webp). All article images are served from this repository.

## When switching domains

Update `url` and `baseurl` in [the Jekyll configuration](../_config.yml), `SITE_URL` in [the Worker configuration](wrangler.jsonc), and the Turnstile allowed hostnames together. Rebuild and check the old article addresses. The blog stores its own images. Existing links to PDFs and the wallet video on the WordPress host still depend on the old uploads path. Preserve those files at their existing addresses or update their links before retiring WordPress.
