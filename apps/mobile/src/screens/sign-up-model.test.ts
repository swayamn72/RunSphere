import { usernameProblem } from '@runsphere/domain';
import { describe, expect, it } from 'vitest';
import {
  anotherUsername,
  birthDateFilled,
  birthDateText,
  readBirthDate,
  stepAsking,
  stepBefore,
  stepHasProblems,
  suggestUsername
} from './sign-up-model';

describe('the way through sign-up', () => {
  it('goes back past the email screen only for an email sign-up', () => {
    const email = { provider: false, choice: true };
    expect(stepBefore('birthday', email)).toBe('name');
    expect(stepBefore('name', email)).toBe('email');
    expect(stepBefore('email', email)).toBe('join');
    expect(stepBefore('join', email)).toBeUndefined();
    expect(stepBefore('name', { provider: true, choice: true })).toBe('join');
    // With email the only way to join there is nothing to choose before it.
    expect(stepBefore('email', { provider: false, choice: false })).toBeUndefined();
  });

  it('knows which screen asks for each field', () => {
    expect(stepAsking('password')).toBe('email');
    expect(stepAsking('username')).toBe('name');
    expect(stepAsking('terms')).toBe('birthday');
    expect(stepHasProblems('name', { username: 'taken' })).toBe(true);
    expect(stepHasProblems('name', { birthDate: 'missing' })).toBe(false);
  });
});

describe('the suggested username', () => {
  it('uses the first name and leaves the surname out', () => {
    expect(suggestUsername('Maya')).toBe('maya_runs');
    expect(suggestUsername('  Maya  Rao ')).toBe('maya_runs');
    expect(suggestUsername('Zoë-Marie')).toMatch(/^zo_?e_marie_runs$/);
    expect(suggestUsername('   ')).toBe('');
  });

  it('always makes one the rules allow', () => {
    for (const name of ['Jo', 'मीरा', '42', 'Bartholomewsonworth', 'Rho', '🏃'])
      for (const username of [suggestUsername(name), anotherUsername(suggestUsername(name), 0.999)])
        expect(usernameProblem(username), `${name} → ${username}`).toBeUndefined();
  });

  it('tries different digits when one is taken, rather than piling them up', () => {
    expect(anotherUsername('maya_runs', 0)).toBe('maya_runs10');
    expect(anotherUsername('maya_runs10', 0.5)).toBe('maya_runs5005');
    expect(anotherUsername('@Maya', 0)).toBe('maya10');
  });
});

describe('typing a date of birth', () => {
  /** What the field shows after each key, starting empty. */
  const type = (keys: string) =>
    [...keys].reduce(
      (shown, key) => birthDateText(readBirthDate(key === '<' ? shown.slice(0, -1) : shown + key)),
      ''
    );

  it('puts the slashes in', () => {
    expect(type('14')).toBe('14');
    expect(type('140')).toBe('14/0');
    expect(type('14081998')).toBe('14/08/1998');
    expect(birthDateFilled(readBirthDate('14/08/1998'))).toBe(true);
    expect(birthDateFilled(readBirthDate('14/08/199'))).toBe(false);
    expect(type('140819987')).toBe('14/08/1998');
  });

  it('adds the zero to a day or month that can only be one digit', () => {
    expect(type('5')).toBe('05');
    expect(type('531996')).toBe('05/03/1996');
    expect(type('1/2/1996')).toBe('01/02/1996');
    expect(type('3')).toBe('3');
  });

  it('can be deleted all the way', () => {
    expect(type('14081998<<<<')).toBe('14/08');
    expect(type('14081998<<<<<<<<')).toBe('');
    expect(type('53<<<<')).toBe('');
  });
});
