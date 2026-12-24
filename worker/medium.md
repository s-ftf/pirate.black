# Pirate Chain on Medium

The [publication archive](https://medium.com/piratechain/all) listed 222 entries on December 24, 2026. Of these, 221 were articles in 14 languages. The remaining entry was [a short reply about Agama](https://medium.com/piratechain/yes-but-use-the-current-version-of-agama-an-load-the-complete-blockchain-as-a-precaution-5698f7983e09).

The import added 219 posts to the 113 from [WordPress](wordpress.md). Two newsletters share an existing post, bringing the blog to 332 articles.

| Edition | How the sources were combined |
| --- | --- |
| [May 2019](../_posts/2019-06-13-piratechain-may-update-2019.html) | Kept the WordPress introduction and added the full update by FishyGuts in place of the link to read it elsewhere. |
| [August 2022](../_posts/2022-09-14-pirate-chain-newsletter-august-2022-edition.html) | Kept the WordPress text and images, adding the missing passages, interviews, ARRRmada coverage and closing section from Medium. |

## Sources and editing

The [Medium map](../_data/medium.json) records the source URL and language under each dated Jekyll filename. Both newsletters also remain in the [WordPress map](../_data/wordpress.json), which preserves their original URLs and publication dates. Other Medium stories use the standard dated blog URLs. Keep these identifiers when editing an article.

The publication, topic and contributor feeds supplied 153 articles. Public story pages supplied 67 more. The [small market cap guide](https://medium.com/piratechain/the-ultimate-guide-to-small-market-cap-cryptocurrencies-part-3-b3d3c68444b8) used the author's [public original on Blockchain SEO](https://blockchainseo.net/small-market-cap-cryptocurrencies-part-3/) for the full text and illustrations. Publication dates were checked against individual stories because older articles sometimes joined the publication years later.

The posts use the [blog renderer](post.mjs) and local WebP images. Video and social embeds open as links. Historical links can expire. The CITEX/Graviex notice had no image and uses the blog's default artwork in the index.

## Checking for duplicates

When adding a story, check the final hexadecimal Medium ID in the map first. Compare the title, language and article text with both archives, including newsletters with different publishing dates. Keep translations in their original language. If the same edition is already present, use the existing post and add only missing material.

The [site check](check-site.rb) checks for duplicate Medium IDs, repeated article text and multiple index entries for one URL. The [editor check](check-editor.cjs) opens each distinct post and checks that saving it without edits preserves its source.
