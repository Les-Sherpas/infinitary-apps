import type { CardPlace, CardPlaces, OwnCardPlace } from "@shared/cardPlace";
import type { Card } from "@shared/cards";
import { type CardsListEntry, cardsListText } from "../prompts/liveVoiceCall";

/**
 * The cards a call's voice can bring up (docs/live-voice.md, "The cards
 * list"): every open card and every row of an automation card, as the home's
 * one place reader (`inf:cards:places`) places them, with each card's task.
 * A closed or ended card is not one of them.
 */
export type CallCard = {
  id: string;
  title: string;
  /** Its task's title. */
  task?: string;
  /** Its task's key, such as INF-16330. */
  key?: string;
  place: CardPlace;
};

/** The card a go-to brings forward: its id and exact title, as the window and phones find it. */
export type GoToCard = { id: string; title: string };

function placeOf(
  place: OwnCardPlace,
): Exclude<CardsListEntry["place"], { inside: string }> {
  if (place.place !== "waiting") return place.place;
  return place.wait.for === "merge"
    ? "waiting-merge"
    : place.wait.for === "answer"
      ? "waiting-answer"
      : "waiting-turn";
}

/**
 * One call's handles: each card gets the next `c<N>` the first time the list
 * names it and keeps it for the whole call, so a handle the voice heard
 * earlier never comes to name another card, even once its card closed.
 */
export class CallCardHandles {
  private readonly byId = new Map<string, string>();
  private readonly byHandle = new Map<string, string>();

  of(id: string): string {
    const known = this.byId.get(id);
    if (known) return known;
    const handle = `c${this.byId.size + 1}`;
    this.byId.set(id, handle);
    this.byHandle.set(handle, id);
    return handle;
  }

  /** The card id a handle names, whatever its case and spacing; none for a handle never given. */
  card(handle: string): string | undefined {
    return this.byHandle.get(handle.trim().toLowerCase());
  }

  /** The handle a card already has, without giving it one. */
  has(id: string): string | undefined {
    return this.byId.get(id);
  }
}

/** An open card: a listed card and where it stands, with no ended card among them. */
type ListedCard = CallCard & { place: Exclude<CardPlace, { place: "ended" }> };

/** The cards a go-to may name: open ones only, so an ended card the stack still draws is left out. */
export function listedCards(cards: readonly CallCard[]): ListedCard[] {
  return cards.flatMap((card) => {
    const place = card.place;
    return place.place === "ended" ? [] : [{ ...card, place }];
  });
}

/** The cards list as the voice reads it, giving each card its handle. */
export function callCardsText(cards: readonly CallCard[], handles: CallCardHandles): string {
  const listed = listedCards(cards);
  // Every card's handle comes before any row names its holder's.
  for (const card of listed) handles.of(card.id);
  return cardsListText(
    listed.map((card): CardsListEntry => {
      const place = card.place;
      const task = card.task && card.task.trim() !== card.title.trim() ? card.task : undefined;
      return {
        handle: handles.of(card.id),
        title: card.title,
        ...(task ? { task } : {}),
        ...(card.key ? { key: card.key } : {}),
        place: place.place === "inside" ? { inside: handles.of(place.holder) } : placeOf(place),
      };
    }),
  );
}

/**
 * The card a go-to naming `handle` brings forward: the open card the handle
 * names, or for a row the automation card that draws it, since the views
 * draw a row only inside that card. Undefined when the handle names no card
 * open now, so nothing moves.
 */
export function goToCard(
  cards: readonly CallCard[],
  handles: CallCardHandles,
  handle: string,
): GoToCard | undefined {
  const id = handles.card(handle);
  if (id === undefined) return undefined;
  const listed = listedCards(cards);
  const named = listed.find((card) => card.id === id);
  const place = named?.place;
  const brought =
    place?.place === "inside" ? listed.find((card) => card.id === place.holder) : named;
  return brought ? { id: brought.id, title: brought.title } : undefined;
}

/**
 * The home's cards for a call: each open card and row where the home's one
 * place reader places it (`CardService.places`), with its task's title and key.
 */
export function homeCallCards(input: {
  places(): CardPlaces;
  card(cardId: string): Card | undefined;
  task(taskId: string): { title: string; key: string } | undefined;
}): () => CallCard[] {
  return () => {
    const { places, rows } = input.places();
    const rowById = new Map(rows.map((row) => [row.id, row]));
    return places.flatMap(({ id, place }) => {
      if (place.place === "ended") return [];
      const card = rowById.get(id) ?? input.card(id);
      if (!card) return [];
      const task = card.taskId ? input.task(card.taskId) : undefined;
      return [
        {
          id,
          title: card.title,
          ...(task?.title ? { task: task.title } : {}),
          ...(task?.key ? { key: task.key } : {}),
          place,
        },
      ];
    });
  };
}
