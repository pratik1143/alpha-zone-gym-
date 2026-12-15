/**
 * Centralized Avatar Resolver for Alpha Zone OS
 * 
 * Rules:
 * 1. Existing valid uploaded profile image is ALWAYS prioritized.
 * 2. If no photo:
 *    - Gender === 'male' -> Male Default Avatar
 *    - Gender === 'female' -> Female Default Avatar
 *    - Gender missing/unknown -> Generic Fallback Avatar
 */

// Small drawings served by this site. They show for everyone without a photo, so
// they must be tiny: the earlier ones were 1-1.6 MB each from other websites.
export const MALE_DEFAULT_AVATAR = '/avatar-male.svg';
export const FEMALE_DEFAULT_AVATAR = '/avatar-female.svg';
export const GENERIC_DEFAULT_AVATAR = MALE_DEFAULT_AVATAR;

export function resolveAvatarUrl(entity: any): string {
  if (!entity) return GENERIC_DEFAULT_AVATAR;

  // 1. Existing valid uploaded photo
  const photo = 
    entity.profilePhotoUrl ||
    entity.photoURL ||
    entity.photoUrl ||
    entity.photo ||
    entity.avatarUrl ||
    entity.avatar ||
    entity.image ||
    entity.firebasePhotoUrl ||
    entity.legacyPhotoUrl;

  if (
    photo && 
    typeof photo === 'string' && 
    photo.trim().length > 5 && 
    !/dicebear\.com|pngtree\.com|vecteezy\.com/.test(photo)
  ) {
    return photo.trim();
  }

  // 2. Gender-based default avatar
  const gender = String(entity.gender || entity.sex || '').trim().toLowerCase();

  if (gender === 'female' || gender === 'f' || gender === 'woman') {
    return FEMALE_DEFAULT_AVATAR;
  }

  if (gender === 'male' || gender === 'm' || gender === 'man') {
    return MALE_DEFAULT_AVATAR;
  }

  // 3. Fallback if gender is unspecified
  return GENERIC_DEFAULT_AVATAR;
}

/**
 * Makes a picked or captured photo small before it is saved. Photos are stored
 * inside the member record, so a large one slows every list that loads members.
 */
export function shrinkPhoto(dataUrl: string, max = 400): Promise<string> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.width * scale);
      canvas.height = Math.round(image.height * scale);
      const context = canvas.getContext('2d');
      if (!context) return resolve(dataUrl);
      // JPEG has no transparency; without this a transparent PNG turns black.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const small = canvas.toDataURL('image/jpeg', 0.82);
      resolve(small.length < dataUrl.length ? small : dataUrl);
    };
    image.onerror = () => resolve(dataUrl);
    image.src = dataUrl;
  });
}

/**
 * Standard Status Labels & Spellings
 */
export type AccountStatus = 'Active' | 'Inactive' | 'Pending' | 'Expired' | 'Frozen';

export function normalizeStatus(statusRaw: any): AccountStatus {
  if (!statusRaw) return 'Active';
  const s = String(statusRaw).trim().toLowerCase();
  if (s === 'inactive' || s === 'inactiv' || s === 'inactivee' || s === 'deactivated' || s === 'disabled') {
    return 'Inactive';
  }
  if (s === 'expired' || s === 'expire') {
    return 'Expired';
  }
  if (s === 'pending') {
    return 'Pending';
  }
  if (s === 'frozen' || s === 'freeze') {
    return 'Frozen';
  }
  return 'Active';
}


/**
 * Member photos from the old software's server are big and slow. Our own CDN
 * resizes them once and keeps them, so a list of 25 faces loads in a blink.
 * Anything else (our own drawings, inline photos) is returned unchanged.
 */
export function fastAvatarUrl(url: string, size = 48): string {
  if (!/^https?:\/\/app2023\.13designstreet\.com\//.test(url)) return url;
  const width = size <= 48 ? 96 : size <= 64 ? 128 : 256;
  return `/_next/image?url=${encodeURIComponent(url)}&w=${width}&q=75`;
}

/** The original address behind a fastAvatarUrl, used when the resizer is unavailable. */
export function originalAvatarUrl(url: string): string {
  if (!url.startsWith('/_next/image?')) return url;
  try {
    return new URL(url, 'http://x').searchParams.get('url') || url;
  } catch {
    return url;
  }
}
