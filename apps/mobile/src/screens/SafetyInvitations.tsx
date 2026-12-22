import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '../components/Text';
import type { SafetyInvitation } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { PrimaryButton, SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { acceptFailureMessage, invitationRowLabel } from './safety-invitations-model';

/**
 * Invitations other runners sent you to be their safety contact. Accepting is
 * yours to do, so this is the only place it happens. Nothing shows when there
 * are none.
 */
export function SafetyInvitations({
  api
}: {
  api: Pick<
    MobileApiClient,
    'listSafetyInvitations' | 'acceptSafetyContact' | 'declineSafetyContact'
  >;
}) {
  const styles = useAppStyles();
  const [invitations, setInvitations] = useState<readonly SafetyInvitation[]>([]);
  const [notes, setNotes] = useState<Readonly<Record<string, string>>>({});
  /** Invitations answered here, either way: they keep their note but lose their buttons. */
  const [answered, setAnswered] = useState<readonly string[]>([]);

  useEffect(() => {
    let active = true;
    void api
      .listSafetyInvitations()
      .then((found) => {
        if (active) setInvitations(found);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);

  const accept = async (invitation: SafetyInvitation) => {
    try {
      await api.acceptSafetyContact(invitation.id);
      setAnswered((current) => [...current, invitation.id]);
      setNotes((current) => ({
        ...current,
        [invitation.id]: `You're ${invitation.inviterDisplayName}'s safety contact now.`
      }));
    } catch (error) {
      setNotes((current) => ({ ...current, [invitation.id]: acceptFailureMessage(error) }));
    }
  };

  const decline = async (invitation: SafetyInvitation) => {
    try {
      await api.declineSafetyContact(invitation.id);
      setAnswered((current) => [...current, invitation.id]);
      setNotes((current) => ({ ...current, [invitation.id]: 'Declined. They won’t be told.' }));
    } catch (error) {
      setNotes((current) => ({ ...current, [invitation.id]: acceptFailureMessage(error) }));
    }
  };

  if (invitations.length === 0) return null;
  return (
    <SettingsGroup title="Invites for you">
      {invitations.map((invitation) => {
        const label = invitationRowLabel(invitation);
        const note = notes[invitation.id];
        return (
          <View key={invitation.id} style={styles.settingBlock}>
            <Text style={styles.rowTitle}>{label.title}</Text>
            <Text style={styles.rowDetail}>{label.detail}</Text>
            {answered.includes(invitation.id) ? null : (
              <View style={styles.cardRow}>
                <View style={styles.flexCopy}>
                  <PrimaryButton
                    compact
                    label="Accept"
                    accessibilityLabel={`Accept ${invitation.inviterDisplayName}'s invite`}
                    onPress={() => void accept(invitation)}
                  />
                </View>
                <View style={styles.flexCopy}>
                  <PrimaryButton
                    compact
                    outlined
                    label="Decline"
                    accessibilityLabel={`Decline ${invitation.inviterDisplayName}'s invite`}
                    onPress={() => void decline(invitation)}
                  />
                </View>
              </View>
            )}
            {note ? (
              <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>
                {note}
              </Text>
            ) : null}
          </View>
        );
      })}
    </SettingsGroup>
  );
}
