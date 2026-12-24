/**
 * GitHub's REST API for the intake shadow's steps with no model (docs/outside-intake.md, "On
 * GitHub, in shadow"). Every call is a read: the workflow's tokens hold no write, and this module
 * sends only GET.
 */

const API = "https://api.github.com";

/** A reader bound to one repository and token. `fetchImpl` stands in for `fetch` in tests. */
export function gitHubReader({ repository, token, fetchImpl = fetch }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "")) throw new Error(`Not a repository: ${repository}`);
  let calls = 0;
  const get = async (path) => {
    const url = path.startsWith("https://") ? path : `${API}${path.replace("{repo}", `repos/${repository}`)}`;
    if (!url.startsWith(`${API}/`)) throw new Error(`Refusing a read outside GitHub's API: ${url}`);
    calls++;
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to GET ${new URL(url).pathname}`);
    return { body: await response.json(), link: response.headers.get("link") ?? "" };
  };
  return {
    get calls() {
      return calls;
    },
    /** One answer's body. */
    async read(path) {
      return (await get(path)).body;
    },
    /**
     * Every page of a list, following GitHub's `next` links up to `maxPages`; a list answer wrapped
     * in an object, such as workflow runs, is unwrapped by `key`.
     */
    async readAll(path, { key, maxPages = 30 } = {}) {
      const rows = [];
      let next = path;
      for (let page = 0; next && page < maxPages; page++) {
        const { body, link } = await get(next);
        rows.push(...(key ? (body[key] ?? []) : body));
        next = link.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
      }
      return rows;
    },
  };
}
