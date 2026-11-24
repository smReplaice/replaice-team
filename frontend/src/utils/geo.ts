export interface GeoFix {
  latitude: number;
  longitude: number;
  gpsAccuracy: number;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function getFixOnce(timeoutMs: number): Promise<GeoFix | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    // maximumAge: 0 — never reuse a cached fix (e.g. captured at home)
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          gpsAccuracy: pos.coords.accuracy,
        }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    );
  });
}

/**
 * Best-of-N fresh GPS fix for office check-in. Indoor first reads are often
 * coarse (upper floors of a tower); retrying a couple of times and keeping the
 * sharpest fix meaningfully improves the accuracy the backend receives.
 */
export async function getBestLocationFix(
  attempts = 3,
  onAttemptError?: (msg: string) => void,
): Promise<GeoFix | null> {
  let best: GeoFix | null = null;
  for (let i = 0; i < attempts; i++) {
    const fix = await getFixOnce(i === 0 ? 8000 : 12000);
    if (fix) {
      if (!best || fix.gpsAccuracy < best.gpsAccuracy) best = fix;
      if (best.gpsAccuracy <= 35) break; // sharp enough — stop early
    }
    if (i < attempts - 1) await wait(1500);
  }
  if (!best && onAttemptError) onAttemptError('Unable to get a location fix. Please allow location access and retry.');
  return best;
}
