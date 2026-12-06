import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { PrimaryButton, Setting, SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { Text } from '../components/Text';
import { failureMessage } from '../failure-copy';
import {
  STRAP_SEARCH_MS,
  forgetStrap,
  loadSavedStrap,
  prepareStrapSearch,
  saveStrap,
  type FoundStrap,
  type StrapScan,
  type StrapSource,
  type StrapStore
} from '../heart-rate-strap-model';
import {
  ADD_STRAP_LABEL,
  LOOKING_LABEL,
  NO_STRAP_FOUND,
  PICK_STRAP,
  REMOVE_STRAP_LABEL,
  STRAP_FAILED,
  STRAP_GROUP_TITLE,
  STRAP_REMOVED,
  searchNotice,
  strapAdded
} from './heart-rate-strap-screen-model';

/**
 * The heart rate strap in "Watches and devices" (ADR-0020 plan 6b): find one
 * nearby, keep it for this account, remove it. Android's "Nearby devices"
 * sheet only ever opens from the tap on Add. The strap itself connects when
 * a run starts (`useStrapDuringRun`).
 */
export function HeartRateStrap({
  accountId,
  source,
  store
}: {
  accountId: string;
  source: StrapSource;
  store: StrapStore;
}) {
  const styles = useAppStyles();
  const [saved, setSaved] = useState<FoundStrap>();
  const [looking, setLooking] = useState(false);
  const [found, setFound] = useState<FoundStrap[]>([]);
  const [line, setLine] = useState<string>();
  const scan = useRef<StrapScan | undefined>(undefined);

  const reload = useCallback(async () => {
    setSaved(await loadSavedStrap(store, accountId));
  }, [accountId, store]);

  useEffect(() => {
    void reload();
    return () => scan.current?.stop();
  }, [reload]);

  const add = async () => {
    setLine(undefined);
    setFound([]);
    try {
      const notice = searchNotice(await prepareStrapSearch(source));
      if (notice) {
        setLine(notice);
        return;
      }
      setLooking(true);
      const nearby: FoundStrap[] = [];
      const search = source.scan((strap) => {
        nearby.push(strap);
        setFound([...nearby]);
      }, STRAP_SEARCH_MS);
      scan.current = search;
      await search.done;
      if (scan.current !== search) return;
      scan.current = undefined;
      setLooking(false);
      if (nearby.length === 0) setLine(NO_STRAP_FOUND);
    } catch (error) {
      setLooking(false);
      setLine(failureMessage(error, STRAP_FAILED));
    }
  };

  const pick = async (strap: FoundStrap) => {
    const search = scan.current;
    scan.current = undefined;
    search?.stop();
    setLooking(false);
    setFound([]);
    try {
      await saveStrap(store, accountId, strap);
      setLine(strapAdded(strap.name));
    } catch (error) {
      setLine(failureMessage(error, STRAP_FAILED));
    }
    await reload();
  };

  const remove = async () => {
    try {
      await forgetStrap(store, accountId);
      setLine(STRAP_REMOVED);
    } catch (error) {
      setLine(failureMessage(error, STRAP_FAILED));
    }
    await reload();
  };

  return (
    <View>
      <SettingsGroup title={STRAP_GROUP_TITLE}>
        {saved ? (
          <>
            <Setting label={saved.name} />
            <Setting label={REMOVE_STRAP_LABEL} destructive onPress={() => void remove()} />
          </>
        ) : (
          <>
            <View style={styles.connectionRow}>
              <View style={styles.connectionCopy}>
                <Text style={styles.connectionDescription}>For live heart rate on phone runs.</Text>
                <Text style={styles.connectionStatus}>Not connected</Text>
              </View>
              <PrimaryButton
                compact
                outlined
                displayLabel={looking ? LOOKING_LABEL : 'Add'}
                label={looking ? LOOKING_LABEL : ADD_STRAP_LABEL}
                accessibilityLabel={ADD_STRAP_LABEL}
                disabled={looking}
                onPress={() => void add()}
              />
            </View>
            {found.length > 0 ? <Text style={styles.settingsHint}>{PICK_STRAP}</Text> : null}
            {found.map((strap) => (
              <Setting key={strap.id} label={strap.name} onPress={() => void pick(strap)} />
            ))}
          </>
        )}
      </SettingsGroup>
      {line ? (
        <Text accessibilityLiveRegion="polite" style={styles.settingsHint}>
          {line}
        </Text>
      ) : null}
    </View>
  );
}
