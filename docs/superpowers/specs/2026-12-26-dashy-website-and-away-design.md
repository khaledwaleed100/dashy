# Dashy: website, then use away from home (design)

Status: waiting for the owner's approval. After approval: one implementation plan per stage (superpowers:writing-plans).

## Intent
The owner wants people to find and install Dashy from a website, and to control his laptop from far away, including touchpad and live screen, over a strongly encrypted link.
Pro and payments are on hold. Home use stays free and unlimited.

## Non-goals
Payments, iPhone, waking a sleeping laptop, files over the away link (later), direct phone-to-laptop connections (later).

## Approaches considered
- Tailscale beside Dashy: little work, but a second app and a VPN. Rejected by the owner.
- Port forwarding: exposes the laptop to the internet. Rejected.
- **Own relay with end-to-end encryption (chosen):** no extra app; more work and a server to watch.
- Website hosting: **Cloudflare** (chosen: same account as the relay, free static hosting, database, admin sign-in). GitHub Pages cannot hold emails or an admin sign-in.

## Stages
| Stage | Delivers | Owner tests |
|---|---|---|
| W1 | Website online (branch `claude/website`), share picture, privacy page | Open on phone and computer; both downloads |
| W2 | Optional email, admin page, download counts | Leave an email; see it in admin; delete it |
| A1 | Encrypted link on home Wi-Fi (0.16.0 beta) | Re-scan; everything still works |
| A2 | Use away from home (0.17.0 beta) | On mobile data: stats, media, touchpad, screen |
| A3 | Remove a phone, data saving, alerts away, limits | Remove the phone; watch data use |

The website's "Coming next" label on Away from home is removed only after A2 works on the owner's devices.

## Website (W1, W2)
- Static pages from `website/` on a Cloudflare Worker; downloads stay on GitHub Releases.
- W2: `POST /api/email` (optional, never required to download; consent text; rate limited), `GET /get/laptop|phone` counts then redirects to GitHub. D1 tables: `emails(email, created_at)`, `downloads(day, file, count)`. No IP addresses kept.
- Admin at `/admin`, behind Cloudflare Access (one-time code to the owner's email; no password to build or leak). List, search, copy, delete.
- Deploy: Cloudflare's own GitHub connection, so no token passes through chat.

## Encrypted link (A1)
- Noise protocol, pattern NNpsk0 with X25519, AES-256-GCM, SHA-256. Not a home-made handshake. Libraries, not own primitives; official Noise test vectors must pass in TypeScript and Java. First task of the plan is a spike that picks the libraries (WebView, Node 22, Android API 24).
- Fresh keys on every connection (a key stolen later does not open old traffic).
- The QR code carries a one-time pairing secret. On first connect the laptop gives that phone its own key; removing a phone deletes its key.
- All four connections are covered: the app (`app/src/app/connection.ts`), the watcher, file transfer and quick answer (`net/LaptopNet.java`, `watch/`, `files/`).
- A 0.16 laptop refuses unencrypted phones and says to update; a 0.16 phone says the same about an old laptop. Pairing again is needed once.
- Both screens can show a check number taken from the handshake.

## Away from home (A2, A3)
- **Relay:** Cloudflare Worker with one Durable Object per laptop. It forwards encrypted frames only. Room name and access token are derived from keys, so the relay never holds a key that opens messages. Caps: message size, two phones, per-day use.
- **Laptop:** connects outward only while "Use away from home" is on. New `agent/src/away/`; `server.ts` accepts a relayed phone through the same small connection interface as a local one, so commands are not duplicated.
- **Phone:** tries home first, then the relay; returns to home by itself. Status shows "Home" or "Away".
- **Away limits:** stats every 3 s and only while the app is open; pointer moves merged to 30 a second; live screen about 5 pictures a second, smaller; text and links work, files do not yet.
- **Laptop switches:** away access (off by default), ask before screen or touchpad from away (off by default), remove phone.

## Problems and answers
| Problem | Answer |
|---|---|
| Relay free limit used up | Home still works; the app says away is unavailable until tomorrow |
| Laptop asleep or off | Say so; suggest Keep awake. It cannot be woken |
| Network blocks the relay | Say so; nothing else changes |
| Lost phone | Remove it on the laptop |
| Relay down or changed | Relay address is a setting; home unaffected |
| Update breaks pairing | Beta first; 0.15.1 stays the normal download until the owner has tested |
| Android developer verification (rollout starting January 2027) | Owner registers as a developer; check current rules before W1 goes public |

## Left to the builder
Exact message framing, file layout inside `away/`, admin page styling (follows the site).
