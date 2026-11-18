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
 * Rejects missing/invalid coords, poor accuracy, and out-of-range positions.
 */
export function validateGeofence(
  reported: { latitude?: number; longitude?: number; accuracy?: number },
  office: { latitude: number; longitude: number; allowedRadiusMeters: number; accuracyThresholdMeters: number },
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

  const accuracy = reported.accuracy ?? 99999;
  const accuracyAdequate = accuracy <= office.accuracyThresholdMeters;
  const withinGeofence = distanceMeters <= office.allowedRadiusMeters;

  if (!accuracyAdequate) {
    return { distanceMeters, withinGeofence, accuracyAdequate, valid: false, reason: 'POOR_GPS_ACCURACY' };
  }
  if (!withinGeofence) {
    return { distanceMeters, withinGeofence, accuracyAdequate, valid: false, reason: 'OUTSIDE_GEOFENCE' };
  }

  return { distanceMeters, withinGeofence, accuracyAdequate, valid: true };
}
