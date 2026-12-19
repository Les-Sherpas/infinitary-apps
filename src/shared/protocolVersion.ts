/**
 * The contract's version numbers, apart from the channels they number
 * (src/shared/ipc.ts), so the window's page reads the version rule
 * (src/shared/contractFeatures.ts) without building the whole contract.
 * Only the preload checks answers and pushes against the contract.
 */

/**
 * The version of THIS contract - the channel set, their schemas, the surface
 * split, and the connection's envelope around them (src/shared/connection.ts).
 * Only a major change edits this line, for anything a client compiled
 * against an older contract could not survive: its major is the number of
 * the one `major-<N>.md` in `src/shared/contract-changes/`. An additive
 * change (a new channel, a new optional field) adds a file of its own there
 * and moves no number, and a feature that needs the other side to have it
 * waits for its name (docs/contract.md, "The version rule";
 * `src/core/connection/contractChanges.ts`, whose test holds this line to
 * the folder). Reported by `inf:app:healthcheck` and the connection's
 * welcome, and published with every core shape in docs/contract.json, so a
 * client can refuse or degrade on a mismatch instead of failing one call at
 * a time.
 */
export const PROTOCOL_VERSION = "16.0.0";

/**
 * The version rule's window for a computer that runs work (docs/contract.md):
 * a home answers every request of such a computer only on its own major (the
 * previous-major allowance is zero), because the home updates it over the
 * connection from the same release. One of any other major, older or newer,
 * is answered its reads only until it is updated.
 */
export const PROTOCOL_MAJORS_BEHIND = 0;

/**
 * The view floor (docs/contract.md, "The version rule"; INF-1649): the oldest
 * major a view - a phone, or a computer with Infinitary open that controls
 * this home - may still change things from. A view updates on its own
 * schedule, a phone through TestFlight or App Review, so a home keeps
 * answering every request of a view from the floor up to its own major.
 * Only a major that breaks what views send or read moves it, to that major;
 * the major's file says which it did (`Views: keep` or `Views: break`,
 * src/shared/contract-changes/README.md), and
 * `src/core/connection/contractChanges.test.ts` holds this line to it.
 * A view says its own floor in its hello (`viewFloor`), so a newer view
 * keeps changing things on an older home its floor reaches.
 */
export const VIEW_FLOOR = 15;
