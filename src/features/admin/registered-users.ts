export type RegisteredGoogleUser = {
  id: string;
  real_name: string | null;
  nickname: string | null;
  verified_school_email: string | null;
  registered_at: string;
  last_sign_in_at: string | null;
  onboarding_completed: boolean;
  ranked_matches: number;
  elo: number | null;
  placed: boolean;
};

const kstDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul",
  dateStyle: "short",
});

const kstTimestamp = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul",
  dateStyle: "short",
  timeStyle: "short",
});

export function formatUserTimestamp(timestamp: string) {
  return kstTimestamp.format(new Date(timestamp));
}

export function summarizeRegisteredUsers(users: RegisteredGoogleUser[], asOf: string) {
  const today = kstDay.format(new Date(asOf));
  return {
    total: users.length,
    signedInToday: users.filter(user =>
      user.last_sign_in_at && kstDay.format(new Date(user.last_sign_in_at)) === today,
    ).length,
    playedRanked: users.filter(user => user.ranked_matches > 0).length,
  };
}

export function filterRegisteredUsers(users: RegisteredGoogleUser[], search: string, newestFirst: boolean) {
  const query = search.trim().normalize().toLowerCase();
  return users
    .filter(user => !query || [user.real_name, user.nickname, user.verified_school_email]
      .some(value => value?.normalize().toLowerCase().includes(query)))
    .sort((a, b) => {
      if (!a.last_sign_in_at) return b.last_sign_in_at ? 1 : 0;
      if (!b.last_sign_in_at) return -1;
      const difference = Date.parse(b.last_sign_in_at) - Date.parse(a.last_sign_in_at);
      return newestFirst ? difference : -difference;
    });
}
