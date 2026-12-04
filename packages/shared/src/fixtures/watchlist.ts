/** Fictional sanctions watchlist. Every entry is invented. */
export interface WatchlistEntry {
  id: string;
  listName: string;
  name: string;
  aliases: string[];
  dateOfBirth?: string;
}

export const SYNTHETIC_WATCHLIST: readonly WatchlistEntry[] = [
  {
    id: "WL-0001",
    listName: "SYNTHETIC-SANCTIONS",
    name: "Viktor Ostrander",
    aliases: ["V. Ostrander", "Viktor Ostrand"],
    dateOfBirth: "1971-03-14",
  },
  {
    id: "WL-0002",
    listName: "SYNTHETIC-SANCTIONS",
    name: "Lena Marchetti-Vos",
    aliases: [],
  },
  {
    id: "WL-0003",
    listName: "SYNTHETIC-PEP",
    name: "Tobias Quellwater",
    aliases: ["Toby Quellwater"],
  },
];
