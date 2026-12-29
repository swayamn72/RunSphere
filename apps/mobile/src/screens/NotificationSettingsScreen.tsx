import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import type { NotificationPreferences } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { pushSupportedOn } from '../launch-features';
import { Text, TextInput } from '../components/Text';
import { BackHeader, PrimaryButton, SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { TEXT_TAP_SLOP } from '../components/touch';
import { useConfirm } from '../components/useConfirm';
import {
  MARKETING_CONSENT_HINT,
  NOTIFICATION_CATEGORY_HINT,
  NOTIFICATION_CATEGORY_LABEL,
  NOTIFICATION_CATEGORY_ORDER,
  PUSH_UNAVAILABLE_HINT,
  hasPreferenceEdits,
  isClockTime,
  notificationsErrorState,
  parseDailyCap,
  preferencesDiff,
  quietHoursSummary,
  setMarketingConsent,
  setPushEnabled,
  setQuietHoursEdge,
  setQuietHoursEnabled,
  toggleCategory
} from './notifications-model';

/**
 * Which alerts a runner gets, and when (milestone 2.9). Opened from the inbox
 * header and from Settings. Nothing changes until Save, and only what changed
 * is sent.
 */
export function NotificationSettingsScreen({
  api,
  onBack,
  onSessionExpired
}: {
  api: MobileApiClient;
  onBack: () => void;
  onSessionExpired: () => void;
}) {
  const styles = useAppStyles();
  const [saved, setSaved] = useState<NotificationPreferences>();
  const [edited, setEdited] = useState<NotificationPreferences>();
  const [failure, setFailure] = useState<'offline' | 'error'>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const { confirmed, confirm } = useConfirm();
  const mounted = useRef(true);

  const load = useCallback(() => {
    setFailure(undefined);
    void api
      .getNotificationPreferences()
      .then((next) => {
        if (!mounted.current) return;
        setSaved(next);
        setEdited(next);
      })
      .catch((error: unknown) => {
        if (!mounted.current) return;
        const state = notificationsErrorState(error);
        if (state === 'session-expired') onSessionExpired();
        else setFailure(state === 'offline' ? 'offline' : 'error');
      });
  }, [api, onSessionExpired]);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => listener.remove();
  }, [onBack]);

  const dirty = saved && edited ? hasPreferenceEdits(saved, edited) : false;

  const commit = async () => {
    if (!saved || !edited) return;
    setBusy(true);
    try {
      const next = await api.updateNotificationPreferences(preferencesDiff(saved, edited));
      if (!mounted.current) return;
      setSaved(next);
      setNotice('');
      confirm();
    } catch {
      if (mounted.current) setNotice('Couldn’t save notification settings. Try again.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <>
      <BackHeader label="Alerts" onBack={onBack} prominent />

      {!edited && (
        <View style={[styles.card, styles.emptyCard]}>
          <Text accessibilityLiveRegion="polite" style={styles.emptyCardText}>
            {failure === 'offline'
              ? 'You’re offline. Check your connection and try again.'
              : failure
                ? 'Couldn’t load your alert settings. Nothing has changed.'
                : 'Loading your alert settings.'}
          </Text>
          {failure && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Try again"
              hitSlop={TEXT_TAP_SLOP}
              onPress={load}
            >
              <Text style={styles.rowTitle}>Try again</Text>
            </Pressable>
          )}
        </View>
      )}

      {edited && (
        <>
          {pushSupportedOn(Platform.OS) && (
            <>
              <SettingsGroup title="Tell me about">
                {NOTIFICATION_CATEGORY_ORDER.map((category) => (
                  <SwitchRow
                    key={category}
                    label={NOTIFICATION_CATEGORY_LABEL[category]}
                    hint={NOTIFICATION_CATEGORY_HINT[category]}
                    value={edited.categories[category] === true}
                    onChange={() => setEdited(toggleCategory(edited, category))}
                  />
                ))}
              </SettingsGroup>

              <SettingsGroup title="On this phone">
                <SwitchRow
                  label="Push alerts"
                  hint={PUSH_UNAVAILABLE_HINT}
                  value={edited.channels.push}
                  onChange={(next) => setEdited(setPushEnabled(edited, next))}
                />
                <SwitchRow
                  label="Quiet hours"
                  hint={
                    edited.quietHours
                      ? `${quietHoursSummary(edited)}. Push alerts wait; your inbox still updates.`
                      : 'Off'
                  }
                  value={edited.quietHours !== undefined}
                  onChange={(next) => setEdited(setQuietHoursEnabled(edited, next))}
                />
                {edited.quietHours && (
                  <View style={styles.settingBlock}>
                    <View style={styles.fieldPair}>
                      <DraftField
                        label="From"
                        accessibilityLabel="Quiet hours start, 24 hour clock"
                        value={edited.quietHours.start}
                        accepts={isClockTime}
                        onAccept={(value) => setEdited(setQuietHoursEdge(edited, 'start', value))}
                      />
                      <DraftField
                        label="Until"
                        accessibilityLabel="Quiet hours end, 24 hour clock"
                        value={edited.quietHours.end}
                        accepts={isClockTime}
                        onAccept={(value) => setEdited(setQuietHoursEdge(edited, 'end', value))}
                      />
                    </View>
                  </View>
                )}
                <View style={styles.settingBlock}>
                  <View style={styles.fieldPair}>
                    <DraftField
                      label="Daily push limit, 1 to 200"
                      accessibilityLabel="Daily push limit"
                      numeric
                      value={String(edited.maxPerDay)}
                      accepts={(value) => parseDailyCap(value) !== undefined}
                      onAccept={(value) =>
                        setEdited({
                          ...edited,
                          maxPerDay: parseDailyCap(value) ?? edited.maxPerDay
                        })
                      }
                    />
                  </View>
                </View>
              </SettingsGroup>
            </>
          )}

          <SettingsGroup title="Email">
            <SwitchRow
              label="Product news"
              hint={MARKETING_CONSENT_HINT}
              value={edited.marketingConsent}
              onChange={(next) => setEdited(setMarketingConsent(edited, next))}
            />
          </SettingsGroup>

          {notice !== '' && (
            <Text accessibilityLiveRegion="polite" style={styles.errorText}>
              {notice}
            </Text>
          )}
          <PrimaryButton
            accessibilityLabel="Save notification settings"
            label={busy ? 'Saving…' : 'Save notification settings'}
            disabled={busy || (!dirty && !confirmed)}
            onPress={() => void commit()}
            confirmed={confirmed}
          />
        </>
      )}
    </>
  );
}

function SwitchRow({
  label,
  hint,
  value,
  onChange
}: {
  label: string;
  hint?: string | undefined;
  value: boolean;
  onChange: (next: boolean) => void;
}) {
  const styles = useAppStyles();
  return (
    <View style={[styles.setting, styles.settingGap]}>
      <View style={styles.flexCopy}>
        <Text style={styles.rowTitle}>{label}</Text>
        {hint && <Text style={styles.rowDetail}>{hint}</Text>}
      </View>
      <ToggleSwitch
        accessibilityLabel={label}
        accessibilityHint={hint}
        onValueChange={onChange}
        value={value}
      />
    </View>
  );
}

/**
 * A field that shows what is being typed and passes on only a complete value.
 * Half a time ("22:0") has to stay on screen or it can't be edited at all; an
 * unfinished one goes back to the last good value on leaving the field.
 */
function DraftField({
  label,
  accessibilityLabel,
  value,
  accepts,
  onAccept,
  numeric = false
}: {
  label: string;
  accessibilityLabel: string;
  value: string;
  accepts: (value: string) => boolean;
  onAccept: (value: string) => void;
  numeric?: boolean;
}) {
  const styles = useAppStyles();
  const [draft, setDraft] = useState<string>();
  return (
    <View style={styles.fieldPairItem}>
      <Text style={styles.rowDetail}>{label}</Text>
      <TextInput
        accessibilityLabel={accessibilityLabel}
        keyboardType={numeric ? 'number-pad' : 'numbers-and-punctuation'}
        maxLength={numeric ? 3 : 5}
        onBlur={() => setDraft(undefined)}
        onChangeText={(next) => {
          setDraft(next);
          if (accepts(next)) onAccept(next);
        }}
        style={styles.input}
        value={draft ?? value}
      />
    </View>
  );
}
