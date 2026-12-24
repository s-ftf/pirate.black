require "digest/sha1"

# Keep navigation separate from the source of each signed article. A collection
# rename or move never rewrites its documents or invalidates their signatures.
Jekyll::Hooks.register :site, :post_read do |site|
  wiki = site.data["wiki"]
  docs = site.collections.fetch("documents").docs
  next if wiki.nil? && docs.empty?

  invalid = ->(message) { raise Jekyll::Errors::FatalException, "Wiki: #{message}" }
  invalid.call("missing _data/wiki.json") unless wiki
  bytes = File.binread(site.in_source_dir("_data/wiki.json"))
  site.data["wiki_revision"] = Digest::SHA1.hexdigest("blob #{bytes.bytesize}\0" + bytes)
  groups = wiki.fetch("collections")
  index = groups.to_h { |group| [group.fetch("slug"), group] }
  invalid.call("expected distinct collection IDs") if index.empty? || index.size != groups.size
  groups.each do |group|
    parent = group["parent"]
    next if parent.nil? || (index.key?(parent) && index[parent]["parent"].nil?)
    invalid.call("invalid parent for #{group['slug']}")
  end

  assigned = wiki.fetch("entries")
  wallet_pages = {}
  wiki.fetch("wallets").each do |wallet|
    %w[installation usage troubleshooting].each do |subject|
      id = "#{wallet.fetch('slug')}-#{subject}"
      invalid.call("duplicate placement of #{id}") if assigned.key?(id) || wallet_pages.key?(id)
      wallet_pages[id] = wallet.fetch("slug")
    end
  end
  missing = (assigned.keys + wallet_pages.keys) - docs.map(&:basename_without_ext)
  invalid.call("missing documents #{missing.join(', ')}") unless missing.empty?
  docs.each do |doc|
    id = doc.basename_without_ext
    if wallet_pages.key?(id)
      doc.data["wiki_wallet"] = wallet_pages[id]
    elsif index.key?(assigned[id])
      doc.data["wiki_group"] = assigned[id]
    else
      invalid.call("no collection for #{id}")
    end
  end

  counts = assigned.values.tally
  children = groups.group_by { |g| g["parent"] }
  site.data["wiki_tree"] = children.fetch(nil).map do |group|
    nested = children.fetch(group["slug"], []).map { |g| g.merge("count" => counts.fetch(g["slug"], 0)) }
    total = counts.fetch(group["slug"], 0) + nested.sum { |g| g["count"] }
    group.merge("count" => total, "children" => nested)
  end
end
