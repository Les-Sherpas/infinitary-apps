import type { SharePreview } from "@shared/cardLinks";

/**
 * The bridge reports selected words only inside a marked part, and a plain-text card, a card past the marking limit
 * and the preview's title have none, so the page's wrapper is one part around them all. Part numbers are offsets
 * into the card's markup, so this one can never name a part the card's markup marks.
 */
const PREVIEW_PAGE_PART = Number.MAX_SAFE_INTEGER;

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * The finished page as the link shows it, the copy's title above its markup: what the Share panel draws in its frame
 * on the Mac and in the phones' card host alike (docs/card-links.md, "The Share panel").
 */
export function sharePreviewPage(preview: Pick<SharePreview, "title" | "html">): string {
  return `<div data-share-preview-page data-inf-target="${PREVIEW_PAGE_PART}" style="padding:var(--space-3);display:flow-root"><h1 data-share-preview-title style="font-size:var(--text-md);font-weight:500;margin:0 0 var(--space-3)">${escapeText(preview.title)}</h1>${preview.html}</div>`;
}
