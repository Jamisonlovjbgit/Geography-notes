/** Boards on the public island that every signed-in player may write on. The database holds the same list. */
export const COMMUNITY_BOARDS = [
  { id: "00000000-0000-4000-85ba-5245b6b7365b", name: "wall-1" },
  { id: "00000000-0000-4000-85ca-525ee6b7365c", name: "wall-2" },
  { id: "00000000-0000-4000-85da-527816b7365c", name: "wall-3" },
  { id: "00000000-0000-4000-85ea-529146b7365d", name: "wall-4" },
  { id: "00000000-0000-4000-836b-e2630b70d172", name: "note-chess" },
] as const;
export const isCommunityBoard = (id: string) => COMMUNITY_BOARDS.some((b) => b.id === id);
