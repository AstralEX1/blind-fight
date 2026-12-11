/// <reference types="vite/client" />

export function makeSponsorFunder(url: string | undefined, invite: string | undefined):
  ((address: string, needWei: bigint) => Promise<void>) | undefined {
  if (!url) return undefined;
  const endpoint = `${url.replace(/\/+$/, "")}/fund`;
  return async (address, _needWei) => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address, invite: invite ?? "" }),
    });
    const result = await response.json().catch(() => null);
    if (result?.status === "denied") throw new Error(result.reason ?? "sponsor-denied");
    if (!response.ok || (result?.status !== "funded" && result?.status !== "already-funded")) {
      throw new Error("sponsor-unavailable");
    }
  };
}

export function sponsorConfig(): { url: string | undefined; invite: string | undefined } {
  return {
    url: import.meta.env.VITE_SPONSOR_URL,
    invite: new URLSearchParams(window.location.search).get("invite") ?? undefined,
  };
}
