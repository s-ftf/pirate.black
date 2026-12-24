require "cgi"
require "digest/sha1"
require "digest/sha2"

# Set the public path before generators (including the feed) read post.url.
# The dated filename remains the stable identifier for edits and image folders.
Jekyll::Hooks.register :site, :post_read do |site|
  archive = site.data.fetch("wordpress", {})
  medium = site.data.fetch("medium", {})
  site.posts.docs.each do |post|
    id = post.basename_without_ext
    if (story = medium[id])
      post.data["medium_url"] = story.fetch("url")
      post.data["lang"] = story.fetch("lang")
    end
    next unless archive.key?(id)

    path = "/blog/#{id[11..]}/"
    unless archive[id] == "https://piratechain.com#{path}"
      raise Jekyll::Errors::FatalException, "Unexpected archive URL for #{id}"
    end
    post.data["permalink"] = path
    post.data["wordpress_url"] = archive[id]
  end
end

# The layout renders the introduction separately so the editor can reopen the
# body on its own. Feed readers that display full content need both parts.
Jekyll::Hooks.register :posts, :post_render do |post|
  intro = CGI.escapeHTML(post.data.fetch("description"))
  post.content = "<p>#{intro}</p>\n#{post.content}"
end

# Git blob IDs let the Worker detect changes to this article since the Pages
# build, even when unrelated changes have landed on main in the meantime.
Jekyll::Hooks.register :documents, :pre_render do |post|
  next unless %w[posts documents].include?(post.collection.label)

  source = File.binread(post.path)
  post.data["revision"] = Digest::SHA1.hexdigest("blob #{source.bytesize}\0" + source)
  section = post.collection.label == "documents" ? "documents" : "blog"
  proof = "/assets/proofs/#{section}/#{post.basename_without_ext}/#{Digest::SHA256.hexdigest(source)}"
  if File.file?(post.site.in_source_dir(proof + ".asc"))
    post.data["proof"] = proof
  end
end

# Serve the signed bytes verbatim, without rendering front matter or Liquid.
Jekyll::Hooks.register :documents, :post_write do |post|
  next unless post.data["proof"]

  path = post.site.in_dest_dir(post.data["proof"] + ".txt")
  FileUtils.mkdir_p(File.dirname(path))
  FileUtils.cp(post.path, path)
end

# The editor writes one HTML block per line. Preserve inline formatting in
# headings and use only the decoded text for the table of contents.
Jekyll::Hooks.register :documents, :post_convert do |post|
  next unless %w[posts documents].include?(post.collection.label)
  # Older newsletters can include dozens of full-size images.
  post.content = post.content.gsub('<img src=', '<img loading="lazy" decoding="async" src=')
  sections = []
  content = post.content.gsub(%r{<h([2-6])>(.*?)</h\1>}) do |heading|
    level, body = Regexp.last_match.captures
    text = CGI.unescapeHTML(body.gsub(/<[^>]+>/, "")).strip
    next heading if text.empty?

    slug = text.downcase.gsub(/[^a-z0-9]+/, "-").delete_prefix("-")[0, 72].delete_suffix("-")
    id = "section-#{sections.length + 1}-#{slug}".delete_suffix("-")
    sections << { "id" => id, "title" => text }
    %Q(<h#{level} id="#{id}">#{body}</h#{level}>)
  end
  if sections.size >= 4
    post.content = content
    post.data["sections"] = sections
  end
end
