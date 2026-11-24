export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface GeoValidationResult {
  distanceMeters: number;
  withinGeofence: boolean;
  accuracyAdequate: boolean;
  valid: boolean;
  reason?: string;
}

/**
 * Haversine formula — distance between two GPS coordinates in metres.
 */
export function haversineDistance(a: GeoPoint, b: GeoPoint): number {
  const R = 6371000; // Earth radius in metres
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 100) / 100;
}

/**
 * Validate reported GPS coordinates against an office geofence.
 * Rejects missing/invalid coords, unacceptably poor accuracy, and out-of-range positions.
 *
 * Accuracy policy (indoor-friendly):
 *  - accuracy ≤ preferredAccuracyMeters  → trusted at face value; standard radius applies.
 *  - preferredAccuracyMeters < accuracy ≤ maxAccuracyMeters → accepted, but the geofence
 *    radius grows by the accuracy shortfall, since a coarse fix may place a genuinely
 *    present employee tens of metres off (typical on upper floors of an office tower).
 *  - accuracy > maxAccuracyMeters → POOR_GPS_ACCURACY rejection.
 *
 * Falls back to the legacy single `accuracyThresholdMeters` (no slack) when the
 * preferred/max pair is absent, so older callers keep their previous behaviour.
 */
export function validateGeofence(
  reported: { latitude?: number; longitude?: number; accuracy?: number },
  office: {
    latitude: number;
    longitude: number;
    allowedRadiusMeters: number;
    accuracyThresholdMeters?: number;
    preferredAccuracyMeters?: number;
    maxAccuracyMeters?: number;
  },
): GeoValidationResult {
  if (
    typeof reported.latitude !== 'number' ||
    typeof reported.longitude !== 'number' ||
    isNaN(reported.latitude) ||
    isNaN(reported.longitude) ||
    Math.abs(reported.latitude) > 90 ||
    Math.abs(reported.longitude) > 180
  ) {
    return { distanceMeters: -1, withinGeofence: false, accuracyAdequate: false, valid: false, reason: 'MISSING_OR_INVALID_COORDINATES' };
  }

  const distanceMeters = haversineDistance(
    { latitude: reported.latitude, longitude: reported.longitude },
    { latitude: office.latitude, longitude: office.longitude },
  );

  const preferred = office.preferredAccuracyMeters ?? office.accuracyThresholdMeters ?? 100;
  const max = office.maxAccuracyMeters ?? office.accuracyThresholdMeters ?? 250;

  const accuracy = reported.accuracy ?? 99999;
  const accuracyAdequate = accuracy <= max; // hard ceiling only

  if (!accuracyAdequate) {
    return { distanceMeters, withinGeofence: false, accuracyAdequate, valid: false, reason: 'POOR_GPS_ACCURACY' };
  }

  // Accuracy-aware slack: coarse (but acceptable) fixes earn extra radius.
  const slack = Math.max(0, accuracy - preferred);
  const effectiveRadius = office.allowedRadiusMeters + slack;
  const withinGeofence = distanceMeters <= effectiveRadius;

  if (!withinGeofence) {
    return { distanceMeters, withinGeofence, accuracyAdequate, valid: false, reason: 'OUTSIDE_GEOFENCE' };
  }

  return { distanceMeters, withinGeofence, accuracyAdequate, valid: true };
}
