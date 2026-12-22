import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { space } from '@runsphere/ui';
import type { TerritoryClaim } from '@runsphere/contracts';
import { CrewMascot } from '../components/CrewMascot';
import { NavigationIcon } from '../components/NavigationIcon';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { crewForAvatar, statusLabel } from './territory-claim-model';
import type { RunnerSelection } from './RunnerProfileSheet';

export function TurfHolder({
  claim,
  onOpenRunner,
  children
}: {
  claim: TerritoryClaim;
  onOpenRunner?: ((runner: RunnerSelection) => void) | undefined;
  children?: ReactNode;
}) {
  const { tokens } = useAppTheme();
  const { owner } = claim;
  const username = !owner.isSelf ? owner.username : undefined;
  const status = statusLabel(claim);
  const detail = [username && `@${username}`, claim.cityTag, status !== 'Held' && status]
    .filter(Boolean)
    .join(' · ');
  const identity = (
    <>
      <View
        style={{
          backgroundColor: tokens.background.surfaceInset,
          borderRadius: 22,
          overflow: 'hidden'
        }}
      >
        <CrewMascot
          character={crewForAvatar(owner.avatarKey)}
          size={44}
          accessibility={{ mode: 'decorative' }}
        />
      </View>
      <View style={{ flex: 1, gap: space.xxs }}>
        <Text
          accessibilityRole="header"
          style={{ fontSize: 17, fontWeight: '700', color: tokens.text.primary }}
        >
          {owner.isSelf ? 'Your turf' : `${owner.displayName}’s turf`}
        </Text>
        {detail ? (
          <Text style={{ fontSize: 13, color: tokens.text.secondary }}>{detail}</Text>
        ) : null}
      </View>
    </>
  );
  const row = { flexDirection: 'row', alignItems: 'center', gap: space.md } as const;
  return (
    <View style={row}>
      {username && onOpenRunner ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open @${username}'s profile`}
          accessibilityHint={`${owner.displayName}’s turf. ${detail}`}
          onPress={() => onOpenRunner({ username })}
          style={({ pressed }) => [row, { flex: 1, minHeight: 48, opacity: pressed ? 0.7 : 1 }]}
        >
          {identity}
          <NavigationIcon name="chevron" size={16} color={tokens.text.secondary} />
        </Pressable>
      ) : (
        <View style={[row, { flex: 1 }]}>{identity}</View>
      )}
      {children}
    </View>
  );
}

/** Let whole metrics wrap together when the reader uses larger text. */
export function TurfStats({ items }: { items: readonly { label: string; value: string }[] }) {
  const { tokens } = useAppTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        rowGap: space.md,
        paddingVertical: space.md
      }}
    >
      {items.map(({ label, value }) => (
        <View
          key={label}
          accessible
          accessibilityLabel={`${label}: ${value}`}
          style={{
            flexGrow: 1,
            flexBasis: 88,
            gap: space.xxs,
            alignItems: 'center',
            paddingHorizontal: space.xs
          }}
        >
          <Text
            style={{
              color: tokens.text.primary,
              fontSize: 17,
              fontWeight: '700',
              fontVariant: ['tabular-nums'],
              textAlign: 'center'
            }}
          >
            {value}
          </Text>
          <Text
            style={{
              color: tokens.text.secondary,
              fontSize: 12,
              lineHeight: 17,
              textAlign: 'center'
            }}
          >
            {label}
          </Text>
        </View>
      ))}
    </View>
  );
}
