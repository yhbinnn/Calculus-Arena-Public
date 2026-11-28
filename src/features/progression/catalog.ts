import { rankTierById } from "@/features/seasons/tiers";

export const achievementCategories = {
  career: "Career",
  skill: "Accuracy & skill",
  competitive: "Competitive",
  mastery: "Unit mastery",
  items: "Item specialist",
  seasonal: "Seasonal",
  legacy: "Legacy",
} as const;

// Settlement metrics and targets are mirrored in the database migration.
const catalog = [
  ["first_blood", "First Blood", "career", "Common", "Win your first counted ranked match.", "Arena Rookie", "wins", 1, "Award"],
  ["contender", "Contender", "career", "Common", "Win 5 counted career ranked matches.", null, "wins", 5, "Flag"],
  ["rising_star", "Rising Star", "career", "Uncommon", "Win 10 counted career ranked matches.", null, "wins", 10, "Star"],
  ["veteran", "Veteran", "career", "Rare", "Win 25 counted career ranked matches.", "Arena Veteran", "wins", 25, "Medal"],
  ["elite_competitor", "Elite Competitor", "career", "Epic", "Win 50 counted career ranked matches.", null, "wins", 50, "Trophy"],
  ["centurion", "Centurion", "career", "Legendary", "Win 100 counted career ranked matches.", "Centurion", "wins", 100, "Crown"],
  ["experienced_solver", "Experienced Solver", "career", "Rare", "Answer 100 distinct questions correctly.", null, "unique_correct", 100, "BookOpen"],
  ["walking_calculator", "Walking Calculator", "career", "Legendary", "Answer 500 distinct questions correctly.", "Walking Calculator", "unique_correct", 500, "Calculator"],
  ["perfect_run", "Perfect Run", "skill", "Common", "Finish a match with at least 5 attempts and every answer correct.", "Perfect Solver", "perfect_attempts", 5, "Target"],
  ["precision_solver", "Precision Solver", "skill", "Rare", "Finish a match with at least 8 attempts and every answer correct.", null, "perfect_attempts", 8, "Crosshair"],
  ["flawless_victory", "Flawless Victory", "skill", "Epic", "Win with at least 8 attempts and every answer correct.", "Flawless Victor", "perfect_win_attempts", 8, "BadgeCheck"],
  ["the_perfectionist", "The Perfectionist", "skill", "Legendary", "Win with at least 10 attempts and every answer correct.", "The Perfectionist", "perfect_win_attempts", 10, "Gem"],
  ["sharp_mind", "Sharp Mind", "skill", "Rare", "Answer 25 distinct difficulty 4–5 questions correctly.", null, "hard_correct", 25, "Brain"],
  ["brilliant_mind", "Brilliant Mind", "skill", "Epic", "Answer 100 distinct difficulty 4–5 questions correctly.", "Brilliant Mind", "hard_correct", 100, "BrainCircuit"],
  ["unstoppable", "Unstoppable", "skill", "Epic", "Give 10 consecutive correct answers in one match.", null, "answer_streak", 10, "TrendingUp"],
  ["beyond_limits", "Beyond Limits", "skill", "Legendary", "Give 15 consecutive correct answers in one match.", "Beyond Limits", "answer_streak", 15, "Infinity"],
  ["hot_streak", "Hot Streak", "competitive", "Uncommon", "Win 3 eligible ranked matches in a row.", "On Fire", "win_streak", 3, "Flame"],
  ["dominant", "Dominant", "competitive", "Epic", "Win 5 eligible ranked matches in a row.", "Dominant", "win_streak", 5, "FlameKindling"],
  ["giant_slayer", "Giant Slayer", "competitive", "Rare", "Win against a placed opponent rated at least 1,000 RP higher after completing your own placements.", "Giant Slayer", "upset_rp", 1000, "Sword"],
  ["against_the_odds", "Against the Odds", "competitive", "Legendary", "Win against a placed opponent rated at least 2,000 RP higher after completing your own placements.", "Against the Odds", "upset_rp", 2000, "Mountain"],
  ["golden_solver", "Golden Solver", "competitive", "Uncommon", "Reach Gold or higher after completing placements.", null, "tier_rp", rankTierById.gold.minimumRp, "Sparkles"],
  ["platinum_mind", "Platinum Mind", "competitive", "Rare", "Reach Platinum or higher after completing placements.", null, "tier_rp", rankTierById.platinum.minimumRp, "Hexagon"],
  ["diamond_solver", "Diamond Solver", "competitive", "Epic", "Reach Diamond or higher after completing placements.", "Diamond Solver", "tier_rp", rankTierById.diamond.minimumRp, "Diamond"],
  ["master_of_the_arena", "Master of the Arena", "competitive", "Legendary", "Reach Master after completing placements.", "Master of the Arena", "tier_rp", rankTierById.master.minimumRp, "Castle"],
  ["limit_breaker", "Limit Breaker", "mastery", "Rare", "Attempt 20 distinct Unit 1 questions with at least 85% first-attempt accuracy.", "Limit Breaker", "unit_1", 20, "ArrowRightToLine"],
  ["differentiation_expert", "Differentiation Expert", "mastery", "Rare", "Attempt 20 distinct Unit 2 questions with at least 85% first-attempt accuracy.", null, "unit_2", 20, "ChartLine"],
  ["chain_reaction", "Chain Reaction", "mastery", "Rare", "Attempt 20 distinct Unit 3 questions with at least 85% first-attempt accuracy.", null, "unit_3", 20, "Link2"],
  ["applied_genius", "Applied Genius", "mastery", "Rare", "Attempt 20 distinct Unit 4 questions with at least 85% first-attempt accuracy.", null, "unit_4", 20, "Cog"],
  ["curve_whisperer", "Curve Whisperer", "mastery", "Rare", "Attempt 20 distinct Unit 5 questions with at least 85% first-attempt accuracy.", "Curve Whisperer", "unit_5", 20, "Spline"],
  ["calculus_master", "Calculus Master", "mastery", "Legendary", "Earn all five Unit mastery achievements.", "Calculus Master", "mastery_count", 5, "GraduationCap"],
  ["guardian", "Guardian", "items", "Uncommon", "Block 10 attacks with Shield.", null, "shield_blocks", 10, "Shield"],
  ["untouchable", "Untouchable", "items", "Epic", "Block 50 attacks with Shield.", "Untouchable", "shield_blocks", 50, "ShieldCheck"],
  ["lights_out", "Lights Out", "items", "Rare", "Successfully apply Blackout 25 times.", null, "blackouts", 25, "Moon"],
  ["chaos_theory", "Chaos Theory", "items", "Rare", "Successfully apply Shuffle 25 times.", null, "shuffles", 25, "Shuffle"],
  ["double_trouble", "Double Trouble", "items", "Epic", "Answer 50 questions correctly while Double Points is active.", "Double Trouble", "doubled_correct", 50, "CopyPlus"],
  ["tactician", "Tactician", "items", "Epic", "Successfully use Blackout, Shuffle, Double Points, and 50/50 and win the same match.", "Tactician", "manual_types_win", 4, "LayoutGrid"],
  ["season_finisher", "Season Finisher", "seasonal", "Uncommon", "Meet the season reward participation requirements.", null, null, 1, "CalendarCheck"],
  ["season_podium", "Season Podium", "seasonal", "Epic", "Finish an official season in the eligible top three.", "Podium Solver", null, 1, "ListOrdered"],
  ["season_champion", "Season Champion", "seasonal", "Legendary", "Finish an official season in eligible first place.", "Season Champion", null, 1, "CircleStar"],
  ["hall_of_fame", "Hall of Fame", "seasonal", "Legendary", "Win three distinct official seasons.", "Hall of Famer", null, 3, "Landmark"],
  ["rival", "Rival", "legacy", "Rare", "Archived award for three battles against the same opponent.", "Rivalry Veteran", null, 0, "Swords"],
  ["speed_demon", "Speed Demon", "legacy", "Rare", "Archived award for winning the Classic speed tiebreak at equal accuracy.", "Speed Solver", null, 0, "Zap"],
] as const;

export type AchievementId = (typeof catalog)[number][0];
export type AchievementCategory = keyof typeof achievementCategories;
const comingSoonAchievements = new Set<AchievementId>(["curve_whisperer", "calculus_master"]);
export const achievementDefinitions = catalog.map(
  ([id, name, category, rarity, description, title, metric, target, icon]) =>
    ({ id, name, category, rarity, description, title, metric, target, icon, comingSoon: comingSoonAchievements.has(id) }),
);
export const achievementCollection = achievementDefinitions.filter(({ category }) => category !== "legacy");
export const activeAchievements = achievementCollection.filter(({ comingSoon }) => !comingSoon);
export const legacyAchievements = achievementDefinitions.filter(({ category }) => category === "legacy");
