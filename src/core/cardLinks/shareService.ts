import type { CardLinkRefusal } from "@shared/cardLinks";

/**
 * The share service's requests the app makes (the infinitary-infra repository's `docs/share-service.md` is the
 * contract): whether sharing is open, and an owner's create, replace, decide and end. Every body that names a card is
 * sealed before it reaches here; this file sends bytes and reads answers, nothing more.
 */

/** The share service and the page at one address, as `share.getinfinitary.com` serves both. */
export const SHARE_SERVICE_ADDRESS = "https://share.getinfinitary.com";

/** How long one request may take before the app says the service could not be reached. */
const REQUEST_MS = 30_000;

export type ServiceAnswer<T> = { ok: true; value: T } | { ok: false; refusal: CardLinkRefusal };

/** The service's refusal words, as the app shows them. */
function refusalOf(status: number, error: string | undefined): CardLinkRefusal {
  if (status === 404) return "gone";
  if (error === "open-links") return "open-links";
  if (status === 413) return "too-big";
  if (status === 429) return "too-many";
  if (error === "sharing-closed" || error === "sharing-stopped") return "closed";
  return "unavailable";
}

export class ShareServiceClient {
  constructor(
    private readonly address: string,
    private readonly fetcher: typeof fetch,
  ) {}

  /** The page's address for a link: its id in the path, its key after `#`, which no browser sends. */
  linkUrl(id: string, linkKey: string): string {
    return `${this.address}/c/${id}#${linkKey}`;
  }

  private async request(
    path: string,
    init: RequestInit,
  ): Promise<{ ok: true; response: Response } | { ok: false; refusal: CardLinkRefusal }> {
    let response: Response;
    try {
      response = await this.fetcher(`${this.address}${path}`, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_MS),
      });
    } catch {
      return { ok: false, refusal: "unreachable" };
    }
    if (response.ok) return { ok: true, response };
    let error: string | undefined;
    try {
      const body = (await response.json()) as { error?: unknown };
      error = typeof body.error === "string" ? body.error : undefined;
    } catch {
      error = undefined;
    }
    return { ok: false, refusal: refusalOf(response.status, error) };
  }

  async open(): Promise<ServiceAnswer<boolean>> {
    const answer = await this.request("/v1/status", { method: "GET" });
    if (!answer.ok) return answer;
    const body = (await answer.response.json().catch(() => undefined)) as
      | { open?: unknown }
      | undefined;
    return { ok: true, value: body?.open === true };
  }

  async create(
    sealed: Uint8Array<ArrayBuffer>,
    fingerprint: string,
    days: number,
  ): Promise<ServiceAnswer<{ id: string; owner: string; expires: number }>> {
    const answer = await this.request("/v1/links", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "Share-Fingerprint": fingerprint,
        "Share-Days": String(days),
      },
      body: sealed,
    });
    if (!answer.ok) return answer;
    const body = (await answer.response.json().catch(() => undefined)) as
      | { id?: unknown; owner?: unknown; expires?: unknown }
      | undefined;
    if (
      typeof body?.id !== "string" ||
      !/^[A-Za-z0-9_-]{22}$/.test(body.id) ||
      typeof body.owner !== "string" ||
      typeof body.expires !== "number"
    )
      return { ok: false, refusal: "unavailable" };
    return { ok: true, value: { id: body.id, owner: body.owner, expires: body.expires } };
  }

  async replace(
    id: string,
    owner: string,
    sealed: Uint8Array<ArrayBuffer>,
  ): Promise<ServiceAnswer<{ version: number }>> {
    const answer = await this.request(`/v1/links/${id}/card`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", Authorization: bearer(owner) },
      body: sealed,
    });
    if (!answer.ok) return answer;
    const body = (await answer.response.json().catch(() => undefined)) as
      | { version?: unknown }
      | undefined;
    return typeof body?.version === "number"
      ? { ok: true, value: { version: body.version } }
      : { ok: false, refusal: "unavailable" };
  }

  async decide(id: string, owner: string, decision?: string): Promise<ServiceAnswer<null>> {
    const answer = await this.request(`/v1/links/${id}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: bearer(owner) },
      body: JSON.stringify(decision ? { decision } : {}),
    });
    return answer.ok ? { ok: true, value: null } : answer;
  }

  async end(id: string, owner: string): Promise<ServiceAnswer<null>> {
    const answer = await this.request(`/v1/links/${id}`, {
      method: "DELETE",
      headers: { Authorization: bearer(owner) },
    });
    return answer.ok || answer.refusal === "gone" ? { ok: true, value: null } : answer;
  }
}

/** The owner key as the share service reads it, in the HTTP authorization header. */
// i18n-exempt: an HTTP header, never shown to a person
const bearer = (owner: string): string => `Bearer ${owner}`;
