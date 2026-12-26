import type { CrewCharacter } from '../crew';

/**
 * The soft colour behind each mascot. It belongs to the character, not to the
 * TURFR palette, so it stays out of `packages/ui`. No text is drawn on it.
 */
export const crewTints: Record<'light' | 'dark', Readonly<Record<CrewCharacter, string>>> = {
  light: {
    rho: '#E9F8C4',
    mira: '#D8ECFD',
    coda: '#FFDFE4',
    bram: '#D5ECD9',
    zuri: '#EADCF8',
    kavi: '#FFF0B8'
  },
  dark: {
    rho: '#34421A',
    mira: '#1C3850',
    coda: '#512A32',
    bram: '#1D3B27',
    zuri: '#3C2A52',
    kavi: '#4B4016'
  }
};
