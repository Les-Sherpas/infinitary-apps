import { expect, it } from "vitest";
import { type ApiProject, type ApiRoute, parseApiRequest } from "./api";
import { ForgeError } from "./forge";
import { parseBitbucketApiRequest } from "./providers/bitbucket/api";
import { parseDataCenterApiRequest } from "./providers/bitbucket/dataCenterApi";
import { parseGitLabApiRequest } from "./providers/gitlab/api";

/**
 * Bounded check of the gateway's path rules on every host's policy
 * (docs/forge.md, "The gateway"). Crew reads were refused 47 times in 807
 * for a path such as `repos/{owner}/{repo}/releases`, given without its
 * leading slash, with words that did not say what passes (INF-15661).
 *
 * 1. Whatever path a crewmate gives, a request the gateway accepts goes to
 *    the host's own API address, under its API path, never another host.
 * 2. A path given without its leading slash reads as the same path with it.
 * 3. A URL, a `host:port` or an empty path is refused, and the refusal names
 *    a path that the same host's policy accepts.
 *
 * Every case: each string of up to 4 characters from the ones that move a
 * URL's host or path (`/ a . : @ % 2 F ? \`), and each host's real path
 * shapes with every such string of up to 3 characters after them, on
 * GitHub, a GitHub Enterprise Server, GitLab, Bitbucket and Bitbucket Data
 * Center.
 */

const ALPHABET = ["/", "a", ".", ":", "@", "%", "2", "F", "?", "\\"];

function strings(length: number): string[] {
  if (length === 0) return [""];
  return strings(length - 1).flatMap((head) => ALPHABET.map((next) => head + next));
}

const UP_TO = (most: number) => Array.from({ length: most + 1 }, (_, n) => strings(n)).flat();

const PROJECT: ApiProject = { owner: "Octo", name: "Meter" };

type Host = {
  name: string;
  base: string;
  route: (method: string, raw: string) => ApiRoute;
  /** Paths as crew read them on this host, without their leading slash. */
  shapes: string[];
};

const GITHUB_SHAPES = [
  "repos/octo/meter/releases?per_page=8",
  "repos/octo/meter/actions/runs/50467040523/jobs?per_page=100",
  "repos/octo/meter/issues/436",
  "search/issues?q=meter+in:title",
];

const HOSTS: Host[] = [
  {
    name: "GitHub",
    base: "https://api.github.com",
    route: (method, raw) => parseApiRequest(method, raw, PROJECT),
    shapes: GITHUB_SHAPES,
  },
  {
    name: "a GitHub Enterprise Server",
    base: "https://github.example.com/api/v3",
    route: (method, raw) => parseApiRequest(method, raw, PROJECT),
    shapes: GITHUB_SHAPES,
  },
  {
    name: "GitLab",
    base: "https://gitlab.example.com/api/v4",
    route: (method, raw) => parseGitLabApiRequest(method, raw, "Group/Sub/Field-Notes"),
    shapes: [
      "projects/group%2Fsub%2Ffield-notes/merge_requests?state=opened",
      "projects/1234/pipelines/987/jobs",
    ],
  },
  {
    name: "Bitbucket",
    base: "https://api.bitbucket.org/2.0",
    route: (method, raw) => parseBitbucketApiRequest(method, raw, PROJECT),
    shapes: ["repositories/octo/meter/pullrequests/7?pagelen=50"],
  },
  {
    name: "Bitbucket Data Center",
    base: "https://bitbucket.example.com",
    route: (method, raw) => parseDataCenterApiRequest(method, raw, PROJECT),
    shapes: [
      "rest/api/latest/projects/OCTO/repos/meter/pull-requests/7?limit=25",
      "rest/build-status/latest/commits/25079bfa53207f8e83fb0d616072d6",
    ],
  },
];

type Outcome = { route: ApiRoute } | { refused: string };

function outcome(host: Host, raw: string): Outcome {
  try {
    return { route: host.route("GET", raw) };
  } catch (caught) {
    if (!(caught instanceof ForgeError)) throw caught;
    return { refused: caught.message };
  }
}

/** RFC 3986's scheme: a letter, then letters, digits, `+`, `-` or `.`, before the first colon. */
function hasScheme(path: string): boolean {
  const colon = path.indexOf(":");
  if (colon < 1) return false;
  const scheme = path.slice(0, colon);
  return /^[A-Za-z]/.test(scheme) && [...scheme].every((char) => /[A-Za-z0-9+.-]/.test(char));
}

it("keeps every accepted path on the host's API, reads one without its leading slash as with it, and answers a URL with a path that passes", () => {
  let cases = 0;
  const short = UP_TO(4);
  const tails = UP_TO(3);
  for (const host of HOSTS) {
    const api = new URL(host.base);
    const under = `${api.pathname.replace(/\/+$/, "")}/`;
    const paths = [...short, ...host.shapes.flatMap((shape) => tails.map((tail) => shape + tail))];
    for (const raw of paths) {
      const at = `${host.name}: ${JSON.stringify(raw)}`;
      const got = outcome(host, raw);
      if ("route" in got) {
        // Rule 1: each host's client sends its API base followed by the route's path.
        const sent = new URL(`${host.base}${got.route.path}`);
        expect(sent.origin, at).toBe(api.origin);
        expect(sent.pathname.startsWith(under), at).toBe(true);
      }
      if (raw === "" || hasScheme(raw)) {
        // Rule 3.
        expect("refused" in got && got.refused, at).toContain("never a URL or host");
        const example = "refused" in got ? /such as (\S+),/.exec(got.refused)?.[1] : undefined;
        expect(example, at).toBeDefined();
        expect(outcome(host, example ?? ""), `${at}, its example`).toHaveProperty("route");
      } else if (!raw.startsWith("/")) {
        // Rule 2.
        expect(got, at).toEqual(outcome(host, `/${raw}`));
      }
      cases++;
    }
    for (const shape of host.shapes)
      expect(outcome(host, shape), `${host.name}: ${shape}`).toHaveProperty("route");
  }
  const shapes = HOSTS.reduce((count, host) => count + host.shapes.length, 0);
  expect(cases).toBe(HOSTS.length * 11_111 + shapes * 1_111);
});
