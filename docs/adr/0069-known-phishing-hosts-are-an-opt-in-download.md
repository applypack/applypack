# 0069 — Known phishing hosts are an opt-in download, checked locally

**Status:** Accepted (2026-12-02). Builds on [0068](./0068-dangerous-links-are-blocked-where-links-are-drawn.md).

## Context

ADR 0068 blocks an address that deceives by its shape. It cannot know that `best-jobs-apply.example` hosts a phishing page: that takes somebody's list. Asking a reputation service about each link would send it the addresses of the postings a person looks at, which a local-first tool does not do. Downloading a whole list and comparing here sends nothing, but it is still a request to a third party, and ApplyPack asks before it makes one (as for the update check).

Four lists were fetched and read on 2026-12-02. URLhaus needs an account key since October 2026. OpenPhish's terms forbid use in a product. PhishTank limits downloads without a key and, read as hosts, names `docs.google.com` thousands of times. Phishing.Database's public copy stopped updating and lists `boards.greenhouse.io`. The malware-filter project's **phishing-filter** needs no account, is about 16 000 hosts in under half a megabyte, leaves out any host in three top-million rankings, named none of the eleven hosts a job seeker meets most (GitHub, Google Docs, the ATS vendors), and answers conditional requests.

## Decision

One switch, off by default: Settings → General → **Link protection** → Known phishing sites. On, ApplyPack downloads `phishing-filter-domains.txt` from the project's own mirror once a week (the cleanup job) and once when the switch is turned on, with a conditional request, a refused redirect and a size ceiling. The hosts are kept in one row of `link_list`; turning the switch off deletes it.

`link-safety.ts:linkDanger` answers `listed` for a host on it. The match is the whole host, with or without `www.`, never the domain above: the list is full of single pages on shared platforms. Each process loads the stored list at most once an hour (`link-list-store.ts:ensureKnownHosts`: the dashboard's request middleware, and the start of every worker run).

The list is CC BY-SA 4.0 and built from OpenPhish, PhishTank and ipthreat. Each install fetches it; ApplyPack neither bundles nor re-hosts it, and the setting names it, its licence and its sources.

## Consequences

With the switch on, a posting whose link leads to a listed host is treated like any other blocked link: no link in a page or a message, a notice that says why, the flag, the Companies card. With it off nothing changes and nothing is requested. A list can be wrong: a real employer's page listed by mistake loses its link until the list drops it, and the address stays readable as text. A download that fails, or comes back with under a thousand hosts, keeps the list in place.

## When to revisit

If the mirror moves or its terms change; if a listed host turns out to be a real posting's more than rarely; if the project stops updating the list.
