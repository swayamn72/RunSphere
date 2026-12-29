import { useState } from 'react';
import { Alert, View } from 'react-native';
import { Pressable } from './Pressable';
import { Text } from './Text';
import type { ReportReason, ReportSubjectType } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import {
  REPORT_ACKNOWLEDGED_NOTICE,
  REPORT_CONSEQUENCE_HINT,
  REPORT_REASONS_IN_ORDER,
  REPORT_REASON_LABEL,
  reportFailureNotice
} from '../screens/moderation-model';
import { SettingsGroup } from './primitives';
import { useAppStyles } from './styles';

export interface ReportSubject {
  type: ReportSubjectType;
  id: string;
  nameLabel: string;
}

/**
 * Pick a reason and send a report (M8 C.9). Google Play's user-generated
 * content policy wants reporting wherever other people's names and content
 * appear, so this is shared by Friends, runner profiles and clubs. The answer
 * is the same acknowledgement whatever happens next: the reporter is never
 * told the outcome for someone else's account.
 */
export function ReportPanel({
  api,
  subject,
  inSheet = false,
  onFinished,
  onCancel
}: {
  api: Pick<MobileApiClient, 'fileReport'>;
  subject: ReportSubject;
  /** The sheet already names the runner and supplies the outer surface. */
  inSheet?: boolean;
  /** Called with the line to show once the report is sent or has failed. */
  onFinished: (notice: string, sent: boolean) => void;
  onCancel: () => void;
}) {
  const styles = useAppStyles();
  const [busy, setBusy] = useState(false);

  const send = async (reason: ReportReason) => {
    setBusy(true);
    try {
      await api.fileReport(subject.type, subject.id, reason);
      onFinished(REPORT_ACKNOWLEDGED_NOTICE, true);
    } catch (error) {
      onFinished(reportFailureNotice(error), false);
    }
    setBusy(false);
  };

  /** One tap must never file a report: the reason is picked, then confirmed. */
  const confirm = (reason: ReportReason) =>
    Alert.alert(`Report ${subject.nameLabel}?`, `Reason: ${REPORT_REASON_LABEL[reason]}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Send report', style: 'destructive', onPress: () => void send(reason) }
    ]);

  const choices = (
    <View>
      <Text style={inSheet ? styles.runnerFeedback : styles.settingsHint}>
        {REPORT_CONSEQUENCE_HINT}
      </Text>
      {REPORT_REASONS_IN_ORDER.map((reason) => (
        <Pressable
          style={({ pressed }) => [
            styles.reportReason,
            inSheet && styles.reportInSheet,
            pressed && styles.buttonPressed
          ]}
          key={reason}
          accessibilityRole="button"
          accessibilityLabel={`Report for ${REPORT_REASON_LABEL[reason]}`}
          disabled={busy}
          onPress={() => confirm(reason)}
        >
          <Text style={styles.rowTitle}>{REPORT_REASON_LABEL[reason]}</Text>
        </Pressable>
      ))}
      <Pressable
        disabled={busy}
        style={styles.reportCancel}
        accessibilityRole="button"
        accessibilityLabel="Cancel the report"
        onPress={onCancel}
      >
        <Text style={styles.secondaryText}>Cancel</Text>
      </Pressable>
    </View>
  );
  return inSheet ? (
    choices
  ) : (
    <SettingsGroup title={`Report ${subject.nameLabel}`}>{choices}</SettingsGroup>
  );
}
