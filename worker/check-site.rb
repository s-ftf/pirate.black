require "cgi"
require "date"
require "digest/sha1"
require "json"
require "rexml/document"
require "yaml"

config = YAML.safe_load_file("_config.yml")
base = config.fetch("baseurl")
archive = File.file?("_data/wordpress.json") ? JSON.parse(File.read("_data/wordpress.json")) : {}
medium = JSON.parse(File.read("_data/medium.json"))
(archive.keys | medium.keys).each do |id|
  abort "Missing archived article #{id}" unless File.file?("_posts/#{id}.html")
end
stories = medium.map do |id, source|
  url = source.fetch("url")
  story = url[%r{\Ahttps://medium\.com/piratechain/(?:[^/?#\s]+-)?([a-f0-9]+)\z}, 1]
  abort "Unexpected Medium URL for #{id}" unless story
  story
end
abort "Duplicate Medium story" unless stories.uniq == stories
Dir.chdir("_site") do
  expected = %w[index.html varrr.html robots.txt sitemap.xml llms.txt assets blog documents review feed.xml]
  abort "Unexpected public files or missing pages" unless Dir.children(".").sort == expected.sort
  %w[documents/index.html documents/manage/index.html blog/index.html blog/write.html assets/vendor/quill/quill.js
     review/index.html assets/js/review.js assets/js/review-wiki.js assets/js/story-reader.js
     assets/js/article.mjs assets/js/wiki-manage.js assets/js/wiki-model.mjs assets/js/footer.js].each do |path|
    abort "Missing #{path}" unless File.file?(path)
  end
end
abort "Review pages must stay out of search results" unless File.read("_site/review/index.html").include?('name="robots" content="noindex"')

entries = File.read("_site/blog/index.html").scan(%r{<article class="entry">.*?</article>}m)
index = entries.to_h { |entry| [entry[%r{<h2><a href="([^"]+)">}, 1], entry] }
abort "Expected one entry per article" unless index.size == entries.size && entries.size == Dir.glob("_posts/*.html").size
home = File.read("_site/index.html")
footer = home[%r{<section [^>]*id="community">.*?</footer>}m]
abort "Missing shared footer" unless footer && footer.include?('class="discord-link"') &&
  footer.include?('id="resources"') && footer.include?('class="watch-footer home-footer"')
resources = footer[%r{<nav [^>]*id="resources">.*?</nav>}m].scan(/href="([^"]+)"/).flatten
abort "Expected Blog below Pirate Documents" unless resources.first(2) == ["#{base}/documents/", "#{base}/blog/"]
menu = home[%r{<div id="site-menu" popover>.*?</nav>}m]
abort "Expected a flat site menu" unless menu && !menu.include?("<details")
destinations = menu.scan(/href="([^"]+)"/).flatten
pages = %w[/ /documents/ /blog/ /varrr.html /blog/write.html /documents/manage/ /review/]
abort "Unexpected menu pages" unless destinations.grep(%r{\A/}) == pages.map { |path| base + path }
review = %Q(href="#{base}/review/">Review submissions</a>)
abort "Missing submission review link in menu" unless menu.include?(review)
%w[blog/index.html documents/manage/index.html].each do |file|
  abort "Missing direct review link on #{file}" unless File.read("_site/#{file}").scan(review).size == 2
end
community, motto = footer.split("<footer", 2)
missing = community.scan(/href="([^"]+)"/).flatten - destinations
abort "Menu missing footer links: #{missing.join(', ')}" unless missing.empty?
abort "Footer motto in menu" if destinations.include?(motto[/href="([^"]+)"/, 1])
discord = community[/class="discord-link" href="([^"]+)"/, 1]
abort "Expected one Discord menu link" unless destinations.count(discord) == 1
repository = "https://github.com/#{config.fetch("repository")}"
abort "Missing GitHub contribution link" unless menu.match?(/<a href="#{Regexp.escape(repository)}"[^>]*>Improve this site</)
editor = File.read("_site/blog/write.html")[%r{<div id="compose".*?<form}m]
abort "Missing editor writing guide" unless editor&.match?(%r{href="#{base}/blog/contributing\.html"[^>]*>Writing guide<})
Dir.glob("_site/**/*.html").each do |path|
  url = base + path.delete_prefix("_site").delete_suffix("index.html")
  abort "Missing menu on #{url}" unless File.read(path).include?('popovertarget="site-menu"')
end
%w[blog/index.html blog/write.html documents/index.html documents/manage/index.html].each do |file|
  html = File.read("_site/#{file}")
  abort "Different footer on #{file}" unless html.include?(footer)
  mast = html[%r{<header class="mast">.*?</header>}m]
  abort "Wrong navigation on #{file}" unless mast && mast.scan('<img ').size == 1 &&
    mast.include?('pirate-wordmark-hero.svg') && !mast.include?('type=document')
end
cards = home.scan(%r{<a class="publication-card".*?</a>}m)
latest = index.keys.first(3)
abort "Homepage articles out of order" unless cards.map { |card| card[/href="([^"]+)"/, 1] } == latest
cards.zip(latest).each do |card, url|
  entry = index.fetch(url)
  abort "Wrong homepage cover or title for #{url}" unless card.include?(entry[/<img src="([^"]+)"/, 1]) &&
    card.include?(entry[%r{<h2><a [^>]+>([^<]+)</a>}, 1])
end
graph = JSON.parse(home[%r{<script type="application/ld\+json">(.*?)</script>}m, 1]).fetch("@graph")
list = graph.find { |item| item["@id"].to_s.end_with?("#publication-items") }
abort "Wrong homepage structured data" unless list.fetch("itemListElement").map { |item| item["url"] } ==
  latest.map { |url| config.fetch("url") + url }
sitemap = File.read("_site/sitemap.xml")
REXML::Document.new(sitemap)
archive_bodies = {}
posts = {}
Dir.glob("_posts/*").each do |path|
  id = File.basename(path, ".html")
  date = Date.iso8601(id[0, 10])
  legacy = archive[id]
  route = legacy ? "/blog/#{id[11..]}/" : "/blog/#{id}/"
  abort "Incorrect WordPress path for #{path}" if legacy && legacy != "https://piratechain.com#{route}"
  url = base + route
  canonical = config.fetch("url") + url
  source = File.binread(path)
  if legacy || medium.key?(id)
    # Translations can have the same headline. Compare the article text
    # independently of formatting, filenames and image paths.
    body = source.dup.force_encoding("UTF-8").split("\n---\n", 2).last
    text = CGI.unescapeHTML(body.gsub(/<[^>]*>/, "")).downcase.gsub(/[^[:alnum:]]/, "")
    abort "Duplicate archive text in #{path} and #{archive_bodies[text]}" if archive_bodies.key?(text)
    archive_bodies[text] = path
  end
  post = YAML.safe_load(source, permitted_classes: [Date, Time])
  posts[canonical] = post
  title = post.fetch("title")
  intro = post["description"]
  abort "Invalid introduction for #{path}" unless intro.is_a?(String) && intro.match?(/[^[:space:]]/) &&
    intro.encode("UTF-16LE").bytesize / 2 <= 500 && !intro.match?(/[\p{Cc}\p{Bidi_Control}\u2028\u2029\ufffe\uffff<>]/)
  revision = Digest::SHA1.hexdigest("blob #{source.bytesize}\0" + source)
  page = File.read("_site#{route}index.html")
  entry = index[url]
  abort "Missing #{path} in archive" unless entry && sitemap.include?("<loc>#{canonical}</loc>")
  abort "Wrong canonical URL for #{path}" unless page.include?(%Q(<link rel="canonical" href="#{canonical}">))
  abort "Wrong title for #{path}" unless CGI.unescapeHTML(page[%r{<h1>([^<]*)</h1>}, 1].to_s) == title &&
    CGI.unescapeHTML(entry[%r{<h2><a [^>]+>([^<]*)</a></h2>}, 1].to_s) == title
  escaped = CGI.escapeHTML(intro)
  abort "Wrong introduction for #{path}" unless page.include?(%Q(<p class="summary">#{escaped}</p>)) &&
    entry.include?(%Q(<p dir="auto">#{escaped}</p>)) &&
    page.include?(%Q(<meta name="description" content="#{escaped}">)) &&
    page.include?(%Q(<meta property="og:description" content="#{escaped}">))
  first = page[%r{<div class="prose">\s*<p>(.*?)</p>}m, 1]
  abort "Repeated introduction in #{path}" if first && CGI.unescapeHTML(first.gsub(/<[^>]*>/, "")).strip == intro
  [page, entry].each do |html|
    abort "Wrong publication date for #{path}" unless html.include?(%Q(<time datetime="#{date}T)) &&
      html.include?(date.strftime("%B %-d, %Y") + "</time>")
  end
  edit = "#{base}/blog/write.html?edit=#{id}" + (legacy ? "&amp;legacy=1" : "")
  abort "Cannot edit #{path}" unless page.include?(%Q(data-revision="#{revision}")) &&
    page.include?(%Q(data-post="#{id}")) && page.include?(%Q(href="#{edit}"))
  byline = page[%r{<div class="byline"[^>]*>.*?</div>}m]
  abort "Unexpected WordPress archive reference for #{path}" if legacy &&
    (byline.include?("From the archive") || byline.include?(%Q(href="#{legacy}")))
  if medium[id]
    lang = medium[id].fetch("lang")
    abort "Wrong language for #{path}" unless page.include?(%Q(<article class="story" lang="#{lang}")) &&
      entry.include?(%Q(<div class="entry-copy" lang="#{lang}"))
    medium_url = medium[id].fetch("url")
    abort "Missing Medium source for #{path}" unless byline.include?(%Q(href="#{CGI.escapeHTML(medium_url)}"))
  end
  anchors = page.scan(%r{<h[2-6] id="(section-[a-z0-9-]+)">}).flatten
  links = page.scan(%r{<a href="#(section-[a-z0-9-]+)">}).flatten
  abort "Broken table of contents for #{path}" unless anchors == links && links.uniq == links
  page.scan(/<img [^>]*src="([^"]+)"/).flatten.each do |src|
    next if src.match?(%r{\Ahttps://avatars\.githubusercontent\.com/u/\d+\?s=64\z})
    abort "Missing image #{src}" unless src.start_with?("#{base}/assets/") &&
      File.file?("_site" + src.delete_prefix(base))
  end
end

feed = REXML::Document.new(File.read("_site/feed.xml")).root.get_elements("entry")
abort "Empty article feed" if feed.empty? && !posts.empty?
feed.each do |article|
  url = article.elements["link"].attributes["href"]
  post = posts.fetch(url)
  intro = post.fetch("description")
  abort "Wrong feed summary for #{url}" unless article.elements["summary"]&.text == intro.strip.gsub(/\s+/, " ")
  opening = "<p>#{CGI.escapeHTML(intro)}</p>"
  content = article.elements["content"]&.text.to_s
  abort "Wrong feed introduction for #{url}" unless content.start_with?(opening) &&
    !content.delete_prefix(opening).lstrip.start_with?(opening)
  if post["image"]
    thumb = article.elements["media:thumbnail"]
    abort "Wrong feed thumbnail for #{url}" unless thumb && thumb.attributes["url"] == config.fetch("url") + base + post["image"]
  end
end

library = File.read("_site/documents/index.html")
registry = File.binread("_data/wiki.json")
wiki = JSON.parse(registry)
revision = Digest::SHA1.hexdigest("blob #{registry.bytesize}\0" + registry)
abort "Incorrect wiki revision" unless File.read("_site/documents/manage/index.html").include?(%Q(data-revision="#{revision}"))
wiki.fetch("collections").each do |group|
  slug = group.fetch("slug")
  abort "Missing collection #{slug}" unless library.include?(%Q(data-folder="#{slug}")) &&
    library.include?(%Q(id="collection/#{slug}")) &&
    library.include?(%Q(href="#{base}/blog/write.html?type=document&amp;collection=#{slug}"))
end
listing = library.scan(%r{<a class="doc-link" href="([^"]+)"}).flatten
ids = library.scan(/\sid="([^"]+)"/).flatten
abort "Duplicate wiki navigation targets" unless ids.uniq == ids
documents = Dir.glob("_documents/*.html")
abort "Expected one link per document" unless listing.size == documents.size
documents.each do |path|
  id = File.basename(path, ".html")
  url = "#{base}/documents/#{id}/"
  source = File.binread(path)
  revision = Digest::SHA1.hexdigest("blob #{source.bytesize}\0" + source)
  page = File.read("_site/documents/#{id}/index.html")
  abort "Missing #{path}" unless listing.include?(url) && sitemap.include?("<loc>#{config.fetch('url')}#{url}</loc>")
  edit = "#{base}/blog/write.html?type=document&amp;edit=#{id}"
  group = wiki.fetch("entries")[id]
  wallet = id.sub(/-(installation|usage|troubleshooting)\z/, "")
  location = group ? %Q(data-collection="#{group}") : %Q(data-wallet="#{wallet}")
  abort "Wrong document controls on #{path}" unless page.include?(%Q(data-revision="#{revision}")) &&
    page.include?(%Q(data-post="#{id}")) && page.include?(%Q(href="#{edit}")) &&
    page.include?(location) && page.include?(%Q(href="#{edit}&amp;action=delete")) == !group.nil?
  page.scan(/<img [^>]*src="([^"]+)"/).flatten.each do |src|
    next if src.match?(%r{\Ahttps://avatars\.githubusercontent\.com/u/\d+\?s=64\z})
    abort "Missing image #{src}" unless src.start_with?("#{base}/assets/") &&
      File.file?("_site" + src.delete_prefix(base))
  end
end
puts "Verified #{entries.length} articles and #{documents.length} documents"
