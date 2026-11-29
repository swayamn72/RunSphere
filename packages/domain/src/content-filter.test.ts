import { describe, expect, it } from 'vitest';
import { containsObjectionableText } from './content-filter.js';

describe('containsObjectionableText', () => {
  it.each([
    'fuck',
    'Mr Fucker',
    'sh1t',
    'SHIT happens',
    'f u c k',
    's.h.i.t',
    'shiiiit',
    'fück',
    'fu​ck',
    'b1tch please',
    'madarchod99',
    'big_n1gga'
  ])('refuses %j', (text) => {
    expect(containsObjectionableText(text)).toBe(true);
  });

  it.each([
    'Grape Runner',
    'Ashita Mehta',
    'Scunthorpe Striders',
    'Brandi',
    'Lunden',
    'Hancock',
    'Therapist Tom',
    'Shivam',
    'Runner 5',
    'Aarav K',
    'आरव',
    '5km before 7'
  ])('allows %j', (text) => {
    expect(containsObjectionableText(text)).toBe(false);
  });
});
