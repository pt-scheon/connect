/* The reactions a team chat message can get: a small fixed set, shared by the server (lib/teamchat.ts) and the chat
   screen, so neither has to trust the other's list. */
export const REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "✅"] as const;
export const REACTION_NAMES: Record<string, string> = { "👍": "Thumbs up", "❤️": "Heart", "😂": "Laughing", "🎉": "Party", "👀": "Looking", "✅": "Done" };
