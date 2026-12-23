# The browser door

A browser the captain pairs opens their first mate as the desktop window does: the same window, drawn from the same build, as a view of the first mate's computer.
It comes in at the browser door, a listener of its own beside the device door (`docs/connection.md`), which keeps refusing every browser.

## Where it listens

The door listens at one fixed port, `BROWSER_DOOR_PORT` (47624, `src/shared/browsers.ts`), and only while a browser is paired or a link to pair one is open (`startBrowserDoor`, `src/core/connection/browserDoor.ts`).
A browser keeps its key for one origin, so the port never moves.

- **On the first mate's computer**: plain http on 127.0.0.1 and ::1, answered as `http://localhost:47624`, which browsers treat as a secure origin.
- **At the computer's Tailscale name**: https with TLS 1.3 on the Tailscale app's own addresses, with the certificate that app gives for the computer's name (`Self.DNSName`, offered in `CertDomains`).

It never listens on a wildcard, a public or another private address.
A paired browser counts as another computer's window, so an administrator's policy that allows no `computer-windows` (`docs/managed-policy.md`) keeps both listeners closed.

A link is handed out only at an origin the door holds the port at once it follows the open link (`HomeBrowserDoor.invite`, `BrowserDoor.serves`): on this computer, 127.0.0.1 and ::1 both, or ::1 missing because the computer has no IPv6 loopback.
While another program, such as another account on this computer, holds the port there, + A browser says so and offers no link on this computer, since that program's page would read the code.
The door holds loopback whole or not at all: while another program holds 127.0.0.1 or ::1 at the port, it listens at neither, so that program cannot pass a page of its own challenges from the door to sign with a paired browser's key.
The limit that remains: while Infinitary is closed, or while that program holds the port, a page it serves at `http://localhost:47624` is the door's own origin to the browser, and can use the key kept there, though it reaches no first mate with it.

### The Tailscale app's certificate

`HomeBrowserDoor` (`src/core/browsers/homeBrowserDoor.ts`) reads the Tailscale app on this computer every minute while a browser is paired or a link is open, and never otherwise (`tailscale status --json`, `src/core/browsers/tailscaleApp.ts`).
Settings -> Devices says where that leaves a browser on another device:

| The Tailscale app | Settings says |
| --- | --- |
| Not running here | To run it and turn on HTTPS certificates |
| Running, with no certificate domain | To turn on MagicDNS and HTTPS in Tailscale's DNS settings, with a button that opens them |
| Offering a certificate, none fetched yet | That the computer's name will appear in public certificate logs, with Get the certificate |
| Fetching, or refused | So, with Try again after a refusal |

Only the captain's press on Get the certificate asks the Tailscale app for one (`tailscale cert`), since Let's Encrypt writes every name it certifies into public certificate logs.
The certificate and its key are kept 0600 in `userData/browsers/`, and renewed by the same command once they are within 30 days of expiring.
An unpackaged run reads `INFINITARY_TAILSCALE_APP_BIN` in place of the installed app, and every test run sets it to `none` unless a test names its own stand-in (`tests/e2e/launch.ts`, `tests/helpers/vitestGlobalSetup.ts`).

## Pairing

+ A browser in Settings -> Devices makes a one-use link, open ten minutes: `http://localhost:47624/pair#<code>` on the first mate's computer, and the same at the Tailscale name, with its code to scan, while the door serves that name.
  The code rides the fragment, which no browser sends to a server.
  A view on another computer offers only the Tailscale link, since localhost there names that computer.

The page the link opens makes a P-256 key with WebCrypto, non-extractable, keeps it in the origin's IndexedDB (`src/web/browserKey.ts`), and sends its public half with the code and its own name, such as "Chrome on a Mac", to `POST /browser/pair` (`BrowserPairing.claim`, `src/core/browsers/browserPairing.ts`).
`BrowserPairing` is the one writer of `userData/browsers/browsers.json`, which keeps each browser's id, name, public key and when it paired; a link is kept in memory as its code's SHA-256 alone.

Settings -> Devices lists each browser, whether a tab of it is open now, and Remove.
Remove takes its key off the list before anything hears of it, and the connection closes its tabs in the same call with `unpaired`; the page then forgets its key and says so.
A tab closed before Remove still holds the key: when it opens again, its challenge names its browser, the door answers `not-paired`, and the page forgets the key and says it is not paired, rather than dialing again.
Leave in the browser's own Settings takes it off the list the same way.
The list is one Tab stop (`docs/keyboard.md`).

## Who gets in

Every refusal happens before any frame (`admitBrowser`, `src/core/connection/browserAdmission.ts`):

| The request | Answer |
| --- | --- |
| Names a Host that is not one of the door's own (a name that only resolves here, DNS rebinding) | 421, and 403 on an upgrade |
| Carries an Origin that is not the origin of that Host | 403 |
| Asks for a challenge, a pairing or the connection without that Origin | 403 |
| Names a challenge the door did not give that origin, already spent or older than 30 seconds | 401 |
| Names a browser not paired now, or a signature its key did not make | 401 |

Each connection asks `POST /browser/challenge` for a fresh nonce and signs `infinitary-browser-door 1`, its origin and the nonce (`browserProofText`), then opens `/connection` with its id, the nonce and the signature.
A nonce opens one upgrade at most, whatever its signature.
`src/core/connection/browserDoor.bounded.test.ts` runs the rule over every combination of Host, Origin, path, challenge, browser and signer up to its bound.

The door hands the socket to the connection as a view (`acceptBrowser`, `src/core/connection/connection.ts`), which checks once more that the browser is paired now.
A browser asks as a phone does: it is the captain, reaches only `reach: "views"` channels, and never opens the secrets page.

## The page

The door serves the window's own build, `out/renderer`, and `out/web/bridge.js`, the page's entry built on its own (`scripts/web-bridge.ts`).
Its page (`browserPage`, `src/core/connection/browserPage.ts`) carries the window's content security policy with `connect-src` naming only the door's own origin, and `frame-ancestors 'none'`.
Every answer says `nosniff`, `no-referrer`, and same-origin for its resources and its opener.

The bridge (`src/web/bridge.ts`) runs before the window's scripts and gives them what the preload gives the desktop window: `createApi` (`src/preload/api.ts`) over the connection (`DoorLink`, `src/web/doorLink.ts`), with the hello a desktop view sends, its pushes and its `live` frames.
A dropped connection dials again with a fresh challenge; an `unpaired` close ends the page.
A `controlOff` close, while an administrator's policy asks for a yes on this computer, keeps the key: the window says control is off as a computer's window does, and dials again at the slowest wait, and the yes there names the browser by its name in the list.

## What stays with the app

A request the desktop app's own program answers is answered in the page (`answerHere`, `src/web/standIns.ts`), in the way that hides what a browser cannot do:

- no dictation (`voice:recognizer` says none), no card overlay key, no Dock, Start at login or updates of its own;
- the window's look kept in the origin's storage, as a desktop view keeps its own;
- the browser's own file picker and downloads in place of the desktop's dialogs and Downloads folder;
- the keys the window takes anywhere, matched in the page.

## Frames

A browser cannot load the desktop's `app-frame:` scheme, so the door serves that scheme's hosts to each paired browser under `/frame/<key>/<host>/` (`BrowserFrames`, `src/main/frames/browserFrames.ts`), and the page's policy names `/frame/` wherever the window's names the scheme.
The key is random, made by the home for that browser while it is paired, and said in that browser's welcome (`frameKey`), before any push, so every card drawn after it loads from it.
Removing the browser forgets its key and ends its mounts; the app's next start makes a new one.

- A card body with a script or a project's typeface, and a panel, mount through `inf:browsers:frame-mount` and `inf:browsers:frame-unmount` on the browser's own connection: the window's frame mounts (`FrameMountRegistry`), held by that browser, which alone reaches them, and ended when its connection drops.
- A served document keeps the desktop's policy with each scheme address at the browser's base, its inline scripts' hashes made again for the addresses they now name, and `sandbox allow-scripts` in its policy, so it has no origin even opened outside its frame.
  Its import map keeps the scheme's addresses its modules import, which map to the base; module bytes are never changed, so their integrity pins hold.
- A `srcdoc` card body the window writes itself (`windowFrameDocument`, `src/shared/browserFrames.ts`) loads its pictures, typefaces and policy from the base, while its scripts and `data-inf-` names stay at the scheme, so their hashes and the names they match hold.
- A frame's message reads its addresses back at the scheme (`windowFrameMessage`), and the window maps one again only where it loads it (`windowFrameText`): the picture viewer, the task files, a marked copy, a sound clip, a mount's frame.
- Every message the window sends a frame goes through `postToFrame` (`src/renderer/src/plugins/frames/postToFrame.ts`), which maps each scheme address it names to the base, so a panel loads the pictures its reads name.
  `scripts/frame-addresses.ts`, part of `pnpm check`, refuses a load site or a frame post that skips the mapping.

Every frame answer says `nosniff` and `cross-origin` for its resources, so the frames' opaque origin reads it, and comes only to a request whose `Origin` is the frames' `null`, the door's own or absent.
The file viewer is the desktop program's still: a card file a browser opens says it cannot be viewed here.
