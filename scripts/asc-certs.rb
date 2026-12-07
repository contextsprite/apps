#!/usr/bin/env ruby
# Keeps TestFlight runs from filling the Apple account with signing
# certificates. Xcode makes a new development certificate on every run when it
# signs with an App Store Connect API key, and an account holds only a few.
#
#   asc-certs.rb sweep        revoke development certificates made through the API
#   asc-certs.rb list FILE    write the ids of all certificates to FILE
#   asc-certs.rb new FILE     revoke development certificates not listed in FILE
#
# Reads KEY_ID, ISSUER and KEY_P8 from the environment. Never prints a
# certificate's name: names can hold a person's name.
require "json"
require "net/http"
require "openssl"

API = "https://api.appstoreconnect.apple.com"
DEV = %w[DEVELOPMENT IOS_DEVELOPMENT].freeze

def b64(s) = [s].pack("m0").tr("+/", "-_").delete("=")

def token
  key = OpenSSL::PKey.read(ENV.fetch("KEY_P8"))
  head = { alg: "ES256", kid: ENV.fetch("KEY_ID"), typ: "JWT" }
  now = Time.now.to_i
  body = { iss: ENV.fetch("ISSUER"), iat: now, exp: now + 600, aud: "appstoreconnect-v1" }
  input = "#{b64(head.to_json)}.#{b64(body.to_json)}"
  der = key.sign(OpenSSL::Digest.new("SHA256"), input)
  r, s = OpenSSL::ASN1.decode(der).value.map { |n| n.value.to_s(2).rjust(32, "\0")[-32..] }
  "#{input}.#{b64(r + s)}"
end

def call(method, url)
  uri = URI(url)
  req = method.new(uri)
  req["Authorization"] = "Bearer #{token}"
  res = Net::HTTP.start(uri.host, uri.port, use_ssl: true) { |h| h.request(req) }
  abort "App Store Connect answered #{res.code} to #{method::METHOD} #{uri.path}" unless res.code.start_with?("2")
  res.body.to_s.empty? ? {} : JSON.parse(res.body)
end

def certs
  out = []
  url = "#{API}/v1/certificates?limit=200"
  while url
    page = call(Net::HTTP::Get, url)
    out.concat(page.fetch("data"))
    url = page.dig("links", "next")
  end
  out
end

def dev?(c) = DEV.include?(c.dig("attributes", "certificateType"))

def via_api?(c)
  a = c.fetch("attributes")
  [a["name"], a["displayName"]].compact.any? { |n| n.include?("Created via API") }
end

def revoke(list)
  list.each { |c| call(Net::HTTP::Delete, "#{API}/v1/certificates/#{c.fetch("id")}") }
  puts "revoked #{list.size} development certificate(s)"
end

all = certs
counts = all.group_by { |c| c.dig("attributes", "certificateType") }.transform_values(&:size)
puts "certificates on the account: #{counts}"

case ARGV[0]
when "sweep"
  revoke(all.select { |c| dev?(c) && via_api?(c) })
when "list"
  File.write(ARGV.fetch(1), all.map { |c| c.fetch("id") }.join("\n"))
when "new"
  path = ARGV.fetch(1)
  if File.exist?(path)
    before = File.read(path).split("\n")
    revoke(all.select { |c| dev?(c) && !before.include?(c.fetch("id")) })
  else
    puts "no list from before the build; nothing revoked"
  end
else
  abort "usage: asc-certs.rb sweep | list FILE | new FILE"
end
