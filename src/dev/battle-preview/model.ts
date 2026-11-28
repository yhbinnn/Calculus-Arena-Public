/** Local demo timeline. This module contains no game mechanics, networking or persistence. */
export const previewScreens = [
  { id: "lobby", label: "Lobby" },
  { id: "searching", label: "Searching for Opponent" },
  { id: "match-found", label: "Match Found" },
  { id: "countdown", label: "Countdown" },
  { id: "active", label: "Active Battle" },
  { id: "opponent-advanced", label: "Opponent Advanced" },
  { id: "close", label: "Close Match" },
  { id: "clutch", label: "Clutch Question" },
  { id: "waiting", label: "Waiting for Opponent" },
  { id: "victory", label: "Victory" },
  { id: "defeat", label: "Defeat" },
  { id: "draw", label: "Draw" },
  { id: "xp", label: "XP / Level Up" },
  { id: "achievement", label: "Achievement Unlock" },
  { id: "rematch", label: "Rematch Request" },
] as const;
export type PreviewScreen = (typeof previewScreens)[number]["id"];
export type DemoFrame = {
  screen: PreviewScreen;
  duration: number;
  question?: number;
  countdown?: number;
};
export const demoFrames: readonly DemoFrame[] = [
  { screen: "lobby", duration: 800 },
  { screen: "searching", duration: 1600 },
  { screen: "match-found", duration: 1000 },
  { screen: "countdown", countdown: 3, duration: 900 },
  { screen: "countdown", countdown: 2, duration: 900 },
  { screen: "countdown", countdown: 1, duration: 900 },
  { screen: "countdown", countdown: 0, duration: 400 },
  { screen: "active", question: 0, duration: 1400 },
  { screen: "opponent-advanced", question: 1, duration: 1200 },
  { screen: "active", question: 1, duration: 1200 },
  { screen: "close", question: 2, duration: 1400 },
  { screen: "active", question: 3, duration: 1400 },
  { screen: "clutch", question: 4, duration: 1600 },
  { screen: "waiting", duration: 1600 },
  { screen: "victory", duration: 2000 },
  { screen: "xp", duration: 1800 },
  { screen: "achievement", duration: 2000 },
  { screen: "rematch", duration: 1600 },
];
export function adjacentScreen(
  screen: PreviewScreen,
  delta: number,
): PreviewScreen {
  const i = previewScreens.findIndex((s) => s.id === screen);
  return previewScreens[
    (i + delta + previewScreens.length) % previewScreens.length
  ]!.id;
}
