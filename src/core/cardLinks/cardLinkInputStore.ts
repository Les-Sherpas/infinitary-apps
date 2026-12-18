import { z } from "zod";
import type { AppDatabase } from "../storage/db";
import { prepared } from "../storage/statements";
import type { Ballot } from "./voteQuestions";

/**
 * What came in from a card's links (docs/card-links.md, "What came in from the link"): each vote and opened note the
 * share service held at the last owner read, and what each link's copy offered votes on. Strangers' words live here
 * and nowhere else: `CardLinkInputStore` is the only writer, `CardLinkInput` the only reader, and no published view,
 * prompt, search or report reads these tables. Rows outlive their link, so the author keeps what came in after the link
 * ends; they go with their card when Purge task data removes it, and with the database on Reset Infinitary. Empty on
 * every existing install; dropping the three tables reverses it (docs/saved-data-compatibility.md, "Card links").
 */
export function addCardLinkInput(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown
  db.exec(`
    CREATE TABLE IF NOT EXISTS card_link_shared (
      link_id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      text TEXT NOT NULL,
      ballots_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS card_link_shared_card ON card_link_shared (card_id);
    CREATE TABLE IF NOT EXISTS card_link_votes (
      link_id TEXT NOT NULL,
      card_id TEXT NOT NULL,
      guest INTEGER NOT NULL,
      q TEXT NOT NULL,
      o TEXT NOT NULL,
      PRIMARY KEY (link_id, guest, q)
    );
    CREATE INDEX IF NOT EXISTS card_link_votes_card ON card_link_votes (card_id);
    CREATE TABLE IF NOT EXISTS card_link_notes (
      link_id TEXT NOT NULL,
      card_id TEXT NOT NULL,
      id TEXT NOT NULL,
      guest INTEGER NOT NULL,
      parent TEXT,
      at INTEGER NOT NULL,
      text TEXT NOT NULL,
      name TEXT,
      place_json TEXT,
      version INTEGER NOT NULL,
      PRIMARY KEY (link_id, id)
    );
    CREATE INDEX IF NOT EXISTS card_link_notes_card ON card_link_notes (card_id);
  `);
}

/** A ballot as kept: the latest version of the link's copy that offered it. */
export type KeptBallot = Ballot & { version: number };

const keptBallotSchema = z.object({
  q: z.string(),
  o: z.string(),
  kind: z.enum(["one", "tick", "button"]),
  name: z.string(),
  value: z.string(),
  label: z.string(),
  version: z.number(),
});

export type SharedRow = {
  linkId: string;
  cardId: string;
  version: number;
  /** The copy's words as the page shows them, squeezed, to tell whether a note's words are still on the card. */
  text: string;
  ballots: KeptBallot[];
  createdAt: number;
};

export type VoteRow = { linkId: string; guest: number; q: string; o: string };

export type NoteRow = {
  linkId: string;
  id: string;
  guest: number;
  parent: string | null;
  at: number;
  text: string;
  name: string | null;
  place: { excerpt?: string; kind?: string; start?: number; picture?: boolean } | null;
  version: number;
};

const placeSchema = z.object({
  excerpt: z.string().optional(),
  kind: z.string().optional(),
  start: z.number().optional(),
  picture: z.boolean().optional(),
});

export class CardLinkInputStore {
  constructor(private readonly db: AppDatabase) {}

  /**
   * A link's copy was sent: its words and what it votes on. Ballots of earlier versions stay, so a vote on an option the
   * card no longer shows keeps its words under "On an earlier version".
   */
  shared(row: Omit<SharedRow, "ballots"> & { ballots: Ballot[] }): void {
    const before = this.sharedOf(row.linkId)?.ballots ?? [];
    const merged = new Map<string, KeptBallot>();
    for (const ballot of before) merged.set(`${ballot.q} ${ballot.o}`, ballot);
    for (const ballot of row.ballots)
      merged.set(`${ballot.q} ${ballot.o}`, { ...ballot, version: row.version });
    // i18n-exempt: SQL, never shown to a person
    prepared(
      this.db,
      `INSERT INTO card_link_shared (link_id, card_id, version, text, ballots_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (link_id) DO UPDATE SET version = excluded.version, text = excluded.text,
         ballots_json = excluded.ballots_json`,
    ).run(
      row.linkId,
      row.cardId,
      row.version,
      row.text,
      JSON.stringify([...merged.values()]),
      row.createdAt,
    );
  }

  private sharedOf(linkId: string): SharedRow | undefined {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(this.db, "SELECT * FROM card_link_shared WHERE link_id = ?").get(linkId) as
      | SharedSqlRow
      | undefined;
    return row ? sharedFromRow(row) : undefined;
  }

  /** Every link a card was shared through, oldest first. */
  sharedFor(cardId: string): SharedRow[] {
    // i18n-exempt: SQL, never shown to a person
    const rows = prepared(
      this.db,
      "SELECT * FROM card_link_shared WHERE card_id = ? ORDER BY created_at, link_id",
    ).all(cardId) as SharedSqlRow[];
    return rows.map(sharedFromRow);
  }

  /**
   * Replaces what one link holds with the service's latest owner read, in one transaction: the read is the whole
   * truth, so a vote taken back or a note withdrawn while the app was away goes, and nothing comes twice.
   */
  replace(linkId: string, cardId: string, votes: readonly VoteRow[], notes: readonly NoteRow[]) {
    this.db.transaction(() => {
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "DELETE FROM card_link_votes WHERE link_id = ?").run(linkId);
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "DELETE FROM card_link_notes WHERE link_id = ?").run(linkId);
      const vote = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "INSERT OR REPLACE INTO card_link_votes (link_id, card_id, guest, q, o) VALUES (?, ?, ?, ?, ?)",
      );
      for (const row of votes) vote.run(linkId, cardId, row.guest, row.q, row.o);
      const note = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        `INSERT OR REPLACE INTO card_link_notes (link_id, card_id, id, guest, parent, at, text, name, place_json, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const row of notes)
        note.run(
          linkId,
          cardId,
          row.id,
          row.guest,
          row.parent,
          row.at,
          row.text,
          row.name,
          row.place ? JSON.stringify(row.place) : null,
          row.version,
        );
    })();
  }

  votesFor(cardId: string): VoteRow[] {
    // i18n-exempt: SQL, never shown to a person
    return (
      prepared(this.db, "SELECT link_id, guest, q, o FROM card_link_votes WHERE card_id = ?").all(
        cardId,
      ) as { link_id: string; guest: number; q: string; o: string }[]
    ).map((row) => ({ linkId: row.link_id, guest: row.guest, q: row.q, o: row.o }));
  }

  notesFor(cardId: string): NoteRow[] {
    // i18n-exempt: SQL, never shown to a person
    const rows = prepared(
      this.db,
      "SELECT * FROM card_link_notes WHERE card_id = ? ORDER BY at, id",
    ).all(cardId) as NoteSqlRow[];
    return rows.map(noteFromRow);
  }

  note(linkId: string, id: string): NoteRow | undefined {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(this.db, "SELECT * FROM card_link_notes WHERE link_id = ? AND id = ?").get(
      linkId,
      id,
    ) as NoteSqlRow | undefined;
    return row ? noteFromRow(row) : undefined;
  }

  /** The author removed a note: it goes with its replies, as the service removes them. */
  removeNote(linkId: string, id: string): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(
      this.db,
      "DELETE FROM card_link_notes WHERE link_id = ? AND (id = ? OR parent = ?)",
    ).run(linkId, id, id);
  }

  /** How many votes and notes each card holds. */
  counts(): { cardId: string; votes: number; notes: number }[] {
    // i18n-exempt: SQL, never shown to a person
    return prepared(
      this.db,
      `SELECT card_id AS cardId,
         (SELECT COUNT(*) FROM card_link_votes v WHERE v.card_id = s.card_id) AS votes,
         (SELECT COUNT(*) FROM card_link_notes n WHERE n.card_id = s.card_id) AS notes
       FROM card_link_shared s GROUP BY card_id`,
    ).all() as { cardId: string; votes: number; notes: number }[];
  }

  /** The cards with anything kept, to find those Purge task data removed. */
  cards(): string[] {
    // i18n-exempt: SQL, never shown to a person
    return (
      prepared(this.db, "SELECT DISTINCT card_id FROM card_link_shared").all() as {
        card_id: string;
      }[]
    ).map((row) => row.card_id);
  }

  /** Forgets everything that came in for a card, once the card itself is gone. */
  forgetCard(cardId: string): void {
    this.db.transaction(() => {
      // i18n-exempt: SQL, never shown to a person
      for (const table of ["card_link_votes", "card_link_notes", "card_link_shared"] as const)
        prepared(this.db, `DELETE FROM ${table} WHERE card_id = ?`).run(cardId);
    })();
  }
}

type SharedSqlRow = {
  link_id: string;
  card_id: string;
  version: number;
  text: string;
  ballots_json: string;
  created_at: number;
};

function sharedFromRow(row: SharedSqlRow): SharedRow {
  const ballots = z.array(keptBallotSchema).safeParse(JSON.parse(row.ballots_json));
  return {
    linkId: row.link_id,
    cardId: row.card_id,
    version: row.version,
    text: row.text,
    ballots: ballots.success ? ballots.data : [],
    createdAt: row.created_at,
  };
}

type NoteSqlRow = {
  link_id: string;
  id: string;
  guest: number;
  parent: string | null;
  at: number;
  text: string;
  name: string | null;
  place_json: string | null;
  version: number;
};

function noteFromRow(row: NoteSqlRow): NoteRow {
  const place = row.place_json ? placeSchema.safeParse(JSON.parse(row.place_json)) : undefined;
  return {
    linkId: row.link_id,
    id: row.id,
    guest: row.guest,
    parent: row.parent,
    at: row.at,
    text: row.text,
    name: row.name,
    place: place?.success ? place.data : null,
    version: row.version,
  };
}
