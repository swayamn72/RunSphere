import { isSafeMascotLabel, type MascotAccessibility } from './mascot';

/** Rho, Mira, Coda and Bram: they speak in guidance and stand on the map. */
export const guideCharacters = ['rho', 'mira', 'coda', 'bram'] as const;

/** Everyone a runner can pick as their picture. */
export const crewCharacters = [...guideCharacters, 'zuri', 'kavi'] as const;

export type CrewCharacter = (typeof crewCharacters)[number];

export interface CrewCharacterMeta {
  readonly name: string;
  /** One line under the name in the picker. */
  readonly role: string;
}

export const crewCharacterMeta: Readonly<Record<CrewCharacter, CrewCharacterMeta>> = {
  rho: { name: 'Rho', role: 'Shows up, most days.' },
  mira: { name: 'Mira', role: 'Always finds a new way round.' },
  coda: { name: 'Coda', role: 'Better with company.' },
  bram: { name: 'Bram', role: 'Knows every corner of home.' },
  zuri: { name: 'Zuri', role: 'Out after dark.' },
  kavi: { name: 'Kavi', role: 'No rush, good view.' }
};

/** The stored picture of a runner who hasn't picked a mascot: their initials. */
export const INITIALS_AVATAR = 'default';

const AVATAR_PREFIX = 'crew-';

/** What a picked mascot is saved as in `cosmetic.avatarKey`. */
export const avatarKeyFor = (character: CrewCharacter | undefined): string =>
  character ? `${AVATAR_PREFIX}${character}` : INITIALS_AVATAR;

/**
 * The mascot this runner picked, or undefined for initials. A key from a newer
 * app version reads as initials rather than as someone else's mascot.
 */
export const pickedCrew = (avatarKey: string | undefined): CrewCharacter | undefined =>
  crewCharacters.find((character) => avatarKey === `${AVATAR_PREFIX}${character}`);

/**
 * Who stands in for a runner where there is no room for initials, such as a
 * map pin. Without a pick, the same key always gives the same guide.
 */
export const crewForAvatar = (avatarKey: string): CrewCharacter => {
  const picked = pickedCrew(avatarKey);
  if (picked) return picked;
  let hash = 0x811c9dc5;
  for (let index = 0; index < avatarKey.length; index += 1) {
    hash ^= avatarKey.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return guideCharacters[hash % guideCharacters.length]!;
};

export interface CrewPresentation {
  readonly accessible: boolean;
  readonly accessibilityLabel: string | undefined;
}

/**
 * Keeps the crew calm guides, matching Loop's rule that mascots never claim
 * authority, rewards, or rejection.
 */
export const crewPresentation = (accessibility: MascotAccessibility): CrewPresentation => {
  if (accessibility.mode === 'meaningful' && !isSafeMascotLabel(accessibility.label)) {
    throw new Error('RunSphere guide labels cannot claim authority, rewards, or rejection.');
  }
  return {
    accessible: accessibility.mode === 'meaningful',
    accessibilityLabel: accessibility.mode === 'meaningful' ? accessibility.label : undefined
  };
};
