"use client";

import { useState } from "react";
import {
  achievementCategories,
  achievementCollection,
  achievementDefinitions,
  activeAchievements,
  legacyAchievements,
  type AchievementCategory,
} from "@/features/progression/catalog";
import type { PlayerProgression } from "@/features/progression/rules";
import { TitleForm } from "./title-form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AchievementCard } from "@/components/arena/achievement-card";
import { XPProgress } from "@/components/arena/xp-progress";
import { SectionHeader } from "@/components/arena/arena-panel";
import { Award, LockKeyhole } from "lucide-react";

type UnlockFilter = "all" | "locked" | "unlocked";

export function ProfileProgression({
  progression,
  editable = false,
  readOnly = false,
}: {
  progression: PlayerProgression;
  editable?: boolean;
  readOnly?: boolean;
}) {
  const [category, setCategory] = useState<"all" | Exclude<AchievementCategory, "legacy">>("all");
  const [status, setStatus] = useState<UnlockFilter>("all");
  const unlocked = progression.achievements.map(entry => entry.achievement_id);
  const owned = new Set(unlocked);
  const activeCount = activeAchievements.filter(badge => owned.has(badge.id)).length;
  const titles = achievementDefinitions.filter(badge => badge.title !== null);
  const filtered = achievementCollection.filter(badge =>
    (category === "all" || category === badge.category) &&
    (status === "all" || owned.has(badge.id) === (status === "unlocked")),
  );

  return (
    <section className="arena-panel mt-7 p-5 sm:p-7" aria-label="Player progression">
      <SectionHeader title="Level & progression" />
      <div className="mt-6 max-w-xl">
        <XPProgress totalXp={progression.total_xp} />
      </div>
      <Tabs defaultValue="achievements" className="mt-7">
        <TabsList aria-label="Profile progression sections" className="h-auto max-w-full flex-wrap">
          <TabsTrigger value="achievements" className="min-h-11 px-4">Achievements</TabsTrigger>
          <TabsTrigger value="legacy" className="min-h-11 px-4">Legacy</TabsTrigger>
          {editable && <TabsTrigger value="titles" className="min-h-11 px-4">Titles</TabsTrigger>}
        </TabsList>
        <TabsContent value="achievements" className="pt-5">
          <p className="text-sm font-semibold">{activeCount}/{activeAchievements.length} active achievements unlocked</p>
          <progress
            className="mt-2 h-2 w-full max-w-xs accent-electric"
            aria-label="Active achievement collection completion"
            value={activeCount}
            max={activeAchievements.length}
          />
          <div className="my-4 grid gap-3 sm:max-w-lg sm:grid-cols-2">
            <label className="field-label">
              Category
              <select className="text-field" value={category} onChange={event => setCategory(event.target.value as typeof category)}>
                <option value="all">All categories</option>
                {Object.entries(achievementCategories).filter(([key]) => key !== "legacy").map(([key, label]) =>
                  <option key={key} value={key}>{label}</option>,
                )}
              </select>
            </label>
            <label className="field-label">
              Status
              <select className="text-field" value={status} onChange={event => setStatus(event.target.value as UnlockFilter)}>
                <option value="all">All statuses</option>
                <option value="unlocked">Unlocked</option>
                <option value="locked">Locked</option>
              </select>
            </label>
          </div>
          <p className="sr-only" role="status">{filtered.length} achievements shown</p>
          {filtered.length === 0 ? (
            <p className="account-caption py-4">No achievements match these filters.</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map(badge => (
                <li key={badge.id}>
                  <AchievementCard id={badge.id} unlocked={owned.has(badge.id)} progress={progression.progress?.[badge.id]} />
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
        <TabsContent value="legacy" className="pt-5">
          <ul className="grid gap-3 sm:grid-cols-2">
            {legacyAchievements.map(badge => (
              <li key={badge.id}><AchievementCard id={badge.id} unlocked={owned.has(badge.id)} /></li>
            ))}
          </ul>
        </TabsContent>
        {editable && (
          <TabsContent value="titles" className="pt-5">
            <ul className="title-collection">
              {titles.map(badge => {
                const earned = owned.has(badge.id);
                return (
                  <li key={badge.id} data-unlocked={earned}>
                    {earned ? <Award size={22} aria-hidden="true" /> : <LockKeyhole size={20} aria-hidden="true" />}
                    <div>
                      <strong>{badge.title}</strong>
                      <span>{progression.equipped_title_id === badge.id ? "Equipped" : earned ? "Unlocked" : badge.comingSoon ? "Coming Soon" : badge.name}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <fieldset disabled={readOnly}>
              <TitleForm unlocked={unlocked} equipped={progression.equipped_title_id} />
            </fieldset>
          </TabsContent>
        )}
      </Tabs>
    </section>
  );
}
