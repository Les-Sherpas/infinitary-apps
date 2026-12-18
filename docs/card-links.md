# Cards shared as links: the web page

A card shared as a link opens on the web at `https://share.getinfinitary.com/c/<id>#<key>`.
Whoever has the link sees the card drawn as the app draws it, votes on its options and buttons, and leaves notes on its words, parts and pictures, live with everyone else on the link.
There are no accounts and no permissions: the link is the access.
This page owns the web page; the share service that keeps the sealed card, votes and notes lives in the `infinitary-infra` repository (its `docs/share-service.md` is the contract the page follows).
The page is `src/share-page/`; what it shares with the app is `src/shared/share/` and `src/shared/plugins/frameVoteScript.ts`.

## Sealed in the browser

The part after `#` is the link's 32-byte key; browsers never send it, so the service never sees it (`src/shared/share/sealing.ts`).
HKDF-SHA256 turns it into four keys: AES-256-GCM keys for the card, for notes and for the author's shown decision, and an HMAC key for votes.
The page reads the sealed card (`GET /v1/links/:id/card`), opens it with the card key and checks it against `sharedCardSchema` (`src/shared/share/sharedCard.ts`): the card's title, its author's typed name, its language and width, the body's markup as the frame draws it, the card stylesheet at the moment of sharing, and its buttons.
A link without a whole key shows "This link is incomplete"; a key that does not open the card shows "This link does not open".

A note is sealed whole with the note key: its words, the name its writer typed, where it points and the card version it was written on.
A vote is two digests: the question's and the option's, HMACs of the question's name and the option's value (`voteDigests`).
A question that takes several answers is a question per option, so each tick is its own vote; the card's buttons are one question.
The service counts digests and relays sealed notes; it reads neither.

## The card's frame

The card is a stranger's page.
It runs in an `<iframe sandbox="allow-scripts">` loaded from a second address, `https://share-frame.getinfinitary.com/frame.html`, whose only job is to write the document the page hands it (`src/share-page/frame.html`).
The page builds that document with the app's own `buildFrameDocument` and bridge, so the card draws exactly as in the app, under the policy `shareFrameCsp` (`src/shared/share/shareFrame.ts`): nothing loads from anywhere, typefaces and pictures ride inside the document as `data:` addresses, and only the scripts it names by hash run.
The frame's own policy (`_headers`, written by `scripts/build-share-page.ts`) is the outer bound, and the page's policy lets the frame show only `frame.html`, so a card that navigates its frame anywhere else is refused.
The sandbox gives the card no storage, forms, popups or downloads, and the `allow` attribute refuses every browser feature it could ask for.
A resource hint such as `<link rel="preconnect">` opens a connection that no content policy governs, so the page takes every `<link>` out of the card's markup before framing it, with the places that hide one from that search yet give one to the frame: `noscript` and `template` elements, which draw nothing in a frame that never runs the card's scripts, and `srcdoc` documents, cleaned the same way.
Markup can parse into another tree once written out and read again, so the clean parses as a whole document, as the frame does, and repeats until a pass gives back exactly what it read; markup that has not settled after four passes opens the damaged-link page.
A card stylesheet holding `</style` is refused, since it would let markup past that cleaning.
`frame.html` is served with `X-DNS-Prefetch-Control: off` and `Connection-Allowlist: ()`.

The page holds the key, the viewer's key, names and the note box.
The frame hears only the bridge's messages and the vote state: counts, words to draw and where notes point.
The line under a vote in the frame says "Your vote counts." and never names who; the page's own "What would you do?" line names the person.
Every typing field in the card is read-only, so nothing a person types goes inside the frame.
A request a card's script makes through the bridge is refused.

### Links

A press on a link in the card asks first: the page shows the whole address, says the author wrote it and nobody checked where it goes, and opens it in a new window only after Open (`src/share-page/links.ts`).
Open is offered only for an https address that is not on the viewer's own computer or phone; any other address shows "This address cannot be opened" with Cancel alone, and nothing opens.
An address is on the viewer's own computer or phone when its host is `localhost` or a name under `.localhost`, or an IPv4 address in `127.0.0.0/8` or `0.0.0.0/8` written alone or inside IPv6 (`::a.b.c.d`, `::ffff:a.b.c.d`), which takes in `::1` and `::`; dots at the end of a host change nothing.
The page reads the address as the browser does, so a host spelled as a whole number, in hex or octal, shortened, with escapes or in capitals is read in its one written form.
A name that a resolver answers with a loopback address is not known before the link opens, so the page cannot refuse it.

### Where a card's own scripts run

`tests/share-page/containment.spec.ts` measures, in Chromium, Firefox and WebKit, whether a framed card with its scripts on can reach another site.
The frame's policy stops every request a script makes, but every engine lets the card open a WebRTC connection, which can carry what the card read to a server it names, and no content policy closes it.
So a card that carries scripts of its own is never drawn on the page: the page shows only a warning that the card cannot be shown on the web and why.
The app's own scripts - the bridge and the vote script - run everywhere.

## Votes

`FRAME_VOTE_SCRIPT` runs inside the frame beside the bridge, and the app's own view of a shared card runs it read-only.
It finds the card's questions (radio groups, checkbox groups and selects), tells the page about them, and turns a press on an option into a vote message; the option itself changes only when the page's next state says so.
The page draws each question's state into the card: a share bar and a count beside each option, which option is this browser's, and a line under the question.

A person sees how a question's votes split only once they voted on it; before that, only how many voted (the captain's answer "After they vote" on question 3).
Pressing an option votes for it; pressing it again takes the vote back.
Once the author decides, voting closes and everyone sees the author's words when they chose to show them; a person who voted on a question still sees its split, and one who did not sees how many voted.
Notes, replies and places on pictures stay open until the link ends.
The card's buttons become "What would you do?" under the card: each is a vote, never an action.

One vote per browser, not per person: each browser keeps a random key per link (`src/share-page/viewer.ts`), which the service counts votes under.
A name is optional, typed once and kept in that browser; without one a person is "Guest 6", and a typed name always reads "(name not checked)".

## Notes

Notes sit beside the card from 760 px and in a bottom sheet below that.
A note points at selected words, a part picked with Point at, or a place marked on a picture, through the same targets the app's own notes use (`frameAnnotationScript`); the card lights each note's place.
A place on a picture is a dragged box or a pressed spot, or from the keyboard: the arrow keys move a box, Shift with them sizes it and Enter writes the note.
Replies are flat: a reply answers a note, never another reply.
A person may delete their own notes.
After the author updates the card, a note whose part changed moves under "On an earlier version".
A note's words, and every name, are drawn as text, never as markup.

## The bot check, limits and Report

Before a browser's first vote or note, and before a report, Cloudflare Turnstile checks that a person is there (`src/share-page/turnstile.ts`); its script loads only then, so a page that is only read loads nothing from anyone else.
Turnstile runs in a frame of its own, `check.html` at the card frame's address, never in the page: its script can read the address of the page it runs in, and the page's address carries the link's key after `#`.
The check frame's address carries only the page's language, it hears nothing from the page, and it sends the page only the check's token or that the check failed, to the page's address alone; its policy (`_headers`) lets it load and connect only to Turnstile.
The published page uses the Turnstile widget made for `share-frame.getinfinitary.com` alone, in managed mode; its public site key is `TURNSTILE_SITE` in `scripts/build-share-page.ts`, and its secret key is kept only by the share service and in Infinitary's Secrets as `share-turnstile-secret`, never in this repository.
Cloudflare refuses that widget on any other address, so a build for other addresses passes its own key with `--turnstile-site`, such as Cloudflare's public test keys.
When the check fails, cannot load or has no site key, the page says nothing was sent; a note's words stay in its box until the service takes the note.
The service holds every limit (docs/share-service.md there): the page says what each refusal means.
Report sends the link's key and a reason, so the person who judges it can open the page; reports from three networks pause the link.

## States

| State | When | What the page shows |
| --- | --- | --- |
| Incomplete | The link has no whole key | "This link is incomplete" |
| Does not open | The key does not open the card | "This link does not open" |
| Ended | The author ended it, or its days passed | "This link has ended" |
| Paused | Reports paused it | "This page is paused" |
| Unavailable | The service does not answer | "This card cannot be shown now" and Try again |
| Updated | The author pressed Update link | The new version and a line saying so |
| Decided | The author decided | Voting closed, and what was decided if shown |

A live connection the service closes for a limit says which limit, and Reconnect where reconnecting helps.

## Words

Every word the page shows is in the catalog's `share` area, in every catalog language (docs/i18n.md).
The page speaks the browser's first language the catalog has; the card's own frame speaks the card's language.

## Never indexed

Every answer carries `X-Robots-Tag: noindex, nofollow, noarchive`, the page names the same in a `robots` meta tag, and it sends no referrer.

## The page's bundle

`node scripts/build-share-page.ts` builds the page into one folder: `index.html` for `/c/*`, `frame.html` and `check.html` for the frame's address, `assets/`, `fonts/` and `_headers`, the headers each part is served with.
With `--archive <folder> --version <version>` it also writes `share-page-<version>.tar.gz`, whose bytes depend only on the files, and `share-page-<version>.tar.gz.sha256`.
The release workflow builds both at the release's version, and its upload job puts the archive on the release's record, where its `.sha256` beside it carries the same line: the bundle and checksum the host of the page's two addresses, in the `infinitary-infra` repository, takes.

## Testing the page

`pnpm exec playwright test --config playwright.share-page.config.ts` runs the page in Chromium, Firefox and WebKit at 390 and 1280 px.
`share-page.yml` runs them on GitHub's hosted Linux for each pushed task branch and pull request that touches the page, its sealing, its frame or its words; Firefox starts only there.
Its setup builds the page for local addresses, makes each card in `tests/share-page/cards/`, left out of the linter, into an envelope as the app does: `decision.html` is kept as the app saved it, and `plan.html` and `plan-without-preview.html` are written for the tests in a plan card's shape, with and without a playable preview, and serves the page, the frame and a collector at three addresses (`tests/share-page/server.ts`).
The tests run against a stand-in of the share service (`tests/share-page/standIn.ts`), which follows the service's rules for what a viewer sees; with `SHARE_SERVICE=http://localhost:8787` they run against the service itself under `wrangler dev` (docs/share-service.md there), set up as that page says with `SHARE_OPERATOR_TOKEN` naming its operator token, so the Report test reads the operators' list; the pause test sends three reports, each naming a different network in `CF-Connecting-IP`.
`tests/share-page/kept.spec.ts` makes every kind of request and message the page sends once, and checks that the link's key goes out only in a Report and that a typed name or note never reaches the card's frame.
`tests/share-page/bundle.spec.ts` checks the release archive and the headers each part is served with.
