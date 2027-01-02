/** Client helpers for My profile. A dropped connection must not leave the page stuck. */

export type ProfileView = { tableName: string; avatar: string; flag: string | null };

export type ProfileLoad =
  | { needLogin: true; error?: undefined; profile?: undefined }
  | { needLogin?: false; error: string; profile?: undefined }
  | { needLogin?: false; error?: undefined; profile: ProfileView };

type Fetcher = typeof fetch;

async function readJson(res: Response) {
  return (await res.json().catch(() => ({}))) as { profile?: ProfileView; error?: string };
}

export async function loadProfile(fetcher: Fetcher = fetch): Promise<ProfileLoad> {
  try {
    const res = await fetcher("/api/me/profile", { cache: "no-store" });
    if (res.status === 401) return { needLogin: true };
    const body = await readJson(res);
    if (!res.ok || !body.profile) return { error: body.error || "Could not load your profile" };
    return { profile: body.profile };
  } catch {
    return { error: "Could not load your profile" };
  }
}

async function saveThenReload(
  url: string,
  body: unknown,
  fail: string,
  fetcher: Fetcher,
): Promise<ProfileLoad> {
  try {
    const res = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await readJson(res);
    if (!res.ok) return { error: json.error || fail };
    const loaded = await loadProfile(fetcher);
    if (loaded.error) return { error: "Saved, but could not refresh your profile. Try again." };
    return loaded;
  } catch {
    return { error: fail };
  }
}

export function saveAvatar(avatar: string, fetcher: Fetcher = fetch) {
  return saveThenReload("/api/me/avatar", { avatar }, "Could not change avatar", fetcher);
}

export function saveFlag(flag: string, fetcher: Fetcher = fetch) {
  return saveThenReload("/api/me/flag", { flag }, "Could not change flag", fetcher);
}
