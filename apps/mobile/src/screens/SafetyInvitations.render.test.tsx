import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { SafetyInvitation } from '@runsphere/contracts';

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Pressable: native('Pressable'),
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));

const { SafetyInvitations } = await import('./SafetyInvitations.js');
const { ApiFailure } = await import('../api-client.js');

const invitation: SafetyInvitation = {
  id: '00000000-0000-4000-8000-000000000001',
  inviterDisplayName: 'Maya',
  inviterUsername: 'maya_runs',
  invitedAt: '2026-12-06T05:00:00.000Z'
};

const texts = (renderer: ReactTestRenderer) =>
  renderer.root
    .findAll((node) => (node.type as unknown) === 'Text')
    .map((node) => [node.props.children].flat().join(''));
const acceptButton = (renderer: ReactTestRenderer) =>
  renderer.root.findAll(
    (candidate) =>
      (candidate.props as { accessibilityLabel?: string }).accessibilityLabel ===
      "Accept Maya's invite"
  );

const render = async (api: Parameters<typeof SafetyInvitations>[0]['api']) => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<SafetyInvitations api={api} />);
  });
  return renderer;
};

describe('safety invitations for you', () => {
  it('shows nothing when nobody has invited you', async () => {
    const renderer = await render({
      listSafetyInvitations: async () => [],
      acceptSafetyContact: vi.fn(),
      declineSafetyContact: vi.fn()
    });
    expect(renderer.toJSON()).toBeNull();
  });

  it('accepts an invitation and confirms it', async () => {
    const acceptSafetyContact = vi.fn(async () => undefined);
    const renderer = await render({
      listSafetyInvitations: async () => [invitation],
      acceptSafetyContact,
      declineSafetyContact: vi.fn()
    });
    expect(texts(renderer)).toContain('Maya wants you as their safety contact');

    await act(async () => (acceptButton(renderer)[0]!.props as { onPress: () => void }).onPress());
    expect(acceptSafetyContact).toHaveBeenCalledWith(invitation.id);
    expect(texts(renderer)).toContain("You're Maya's safety contact now.");
    expect(acceptButton(renderer)).toHaveLength(0);
  });

  it('says an invitation has ended when it can no longer be accepted', async () => {
    const renderer = await render({
      listSafetyInvitations: async () => [invitation],
      acceptSafetyContact: async () => {
        throw new ApiFailure(403, 'Safety contact cannot be accepted');
      },
      declineSafetyContact: vi.fn()
    });
    await act(async () => (acceptButton(renderer)[0]!.props as { onPress: () => void }).onPress());
    expect(texts(renderer)).toContain('This invitation has ended.');
    expect(texts(renderer).join(' ')).not.toMatch(/cannot be accepted/);
  });

  it('declines an invitation without telling the sender', async () => {
    const declineSafetyContact = vi.fn(async () => undefined);
    const renderer = await render({
      listSafetyInvitations: async () => [invitation],
      acceptSafetyContact: vi.fn(),
      declineSafetyContact
    });
    const declineButton = renderer.root.find(
      (candidate) =>
        (candidate.props as { accessibilityLabel?: string }).accessibilityLabel ===
        "Decline Maya's invite"
    );
    await act(async () => (declineButton.props as { onPress: () => void }).onPress());
    expect(declineSafetyContact).toHaveBeenCalledWith(invitation.id);
    expect(texts(renderer)).toContain('Declined. They won’t be told.');
    expect(acceptButton(renderer)).toHaveLength(0);
  });
});
