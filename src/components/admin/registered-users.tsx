"use client";

import { useState } from "react";
import { RankBadge } from "@/components/seasons/rank-badge";
import {
  filterRegisteredUsers,
  formatUserTimestamp,
  summarizeRegisteredUsers,
  type RegisteredGoogleUser,
} from "@/features/admin/registered-users";
import { displayRp, formatRp } from "@/features/seasons/rules";
import { tierAtRp } from "@/features/seasons/tiers";

const number = new Intl.NumberFormat("en-US");
const columns = [
  "Real name", "Nickname", "Verified school email", "Registered (KST)",
  "Last sign-in (KST)", "Onboarding", "Ranked matches", "Current RP", "Tier",
];

function Timestamp({ value }: { value: string | null }) {
  return value ? <time dateTime={value}>{formatUserTimestamp(value)}</time> : "—";
}

export function RegisteredUsers({ users, asOf }: { users: RegisteredGoogleUser[]; asOf: string }) {
  const [search, setSearch] = useState("");
  const [newestFirst, setNewestFirst] = useState(true);
  const summary = summarizeRegisteredUsers(users, asOf);
  const filtered = filterRegisteredUsers(users, search, newestFirst);

  return (
    <div className="space-y-5">
      <dl className="grid gap-3 sm:grid-cols-3">
        {([
          ["Registered Google users", summary.total],
          ["Signed in today (KST)", summary.signedInToday],
          ["Played ranked matches", summary.playedRanked],
        ] satisfies [string, number][]).map(([label, count]) => (
          <div key={label} className="arena-panel p-5">
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="mt-1 text-3xl font-semibold tabular-nums">{number.format(count)}</dd>
          </div>
        ))}
      </dl>

      <section className="arena-panel min-w-0 p-4 sm:p-6" aria-labelledby="registered-users-heading">
        <h2 id="registered-users-heading">Registered users</h2>
        <p className="mt-1 text-sm text-muted">Ranked matches count rated games across all seasons. RP and tier are for the current season.</p>
        <div className="my-4 flex flex-wrap items-end gap-3">
          <label className="field-label min-w-0 flex-1">
            Search users
            <input
              className="text-field mt-1 w-full"
              type="search"
              placeholder="Name, nickname, or school email"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </label>
          <label className="field-label">
            Sort by last sign-in
            <select
              className="text-field mt-1 block"
              value={newestFirst ? "newest" : "oldest"}
              onChange={event => setNewestFirst(event.target.value === "newest")}
            >
              <option value="newest">Most recent first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </label>
        </div>
        <p className="mb-2 text-sm text-muted" role="status">
          {number.format(filtered.length)} of {number.format(users.length)} users
        </p>
        <div className="overflow-x-auto" role="region" aria-label="Registered users table" tabIndex={0}>
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-line text-muted">
                {columns.map((column, index) => (
                  <th
                    key={column}
                    scope="col"
                    className="whitespace-nowrap px-3 py-3 font-semibold"
                    aria-sort={index === 4 ? (newestFirst ? "descending" : "ascending") : undefined}
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length ? filtered.map(user => (
                <tr key={user.id} className="border-b border-line last:border-b-0">
                  <td className="min-w-28 px-3 py-3 font-medium">{user.real_name ?? "—"}</td>
                  <td className="min-w-24 px-3 py-3">{user.nickname ?? "—"}</td>
                  <td className="px-3 py-3">{user.verified_school_email ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-3 tabular-nums"><Timestamp value={user.registered_at} /></td>
                  <td className="whitespace-nowrap px-3 py-3 tabular-nums"><Timestamp value={user.last_sign_in_at} /></td>
                  <td className="whitespace-nowrap px-3 py-3">{user.onboarding_completed ? "Complete" : "Pending"}</td>
                  <td className="px-3 py-3 tabular-nums">{number.format(user.ranked_matches)}</td>
                  <td className="px-3 py-3 tabular-nums">{user.elo === null ? "—" : formatRp(user.elo)}</td>
                  <td className="px-3 py-3"><RankBadge tier={user.placed && user.elo !== null ? tierAtRp(displayRp(user.elo)) : undefined} /></td>
                </tr>
              )) : (
                <tr><td className="px-3 py-6 text-muted" colSpan={columns.length}>
                  {users.length ? "No users match your search." : "No registered Google users."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
