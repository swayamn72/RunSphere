import { Image, View } from 'react-native';
import { crewArt } from '../crew-assets';
import { crewPresentation, type CrewCharacter } from '../crew';
import type { MascotAccessibility } from '../mascot';
import { crewTints } from '../theme/crew-tints';
import { useAppTheme } from '../theme/theme';

/** One crew mascot, full body and still. `MovingMascot` is the lively one. */
export function CrewMascot({
  character,
  size = 76,
  accessibility
}: {
  character: CrewCharacter;
  size?: number;
  accessibility: MascotAccessibility;
}) {
  const { accessible, accessibilityLabel } = crewPresentation(accessibility);
  return (
    <Image
      accessible={accessible}
      accessibilityRole={accessible ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
      source={crewArt[character].source}
      style={{ width: size, height: size }}
      resizeMode="contain"
    />
  );
}

/** How much larger than the circle the picture is drawn, so the face fills it. */
const AVATAR_ZOOM = 1.45;

/** A mascot's face in a circle. Always beside a name, so never read out itself. */
export function CrewAvatar({ character, size }: { character: CrewCharacter; size: number }) {
  const { colorScheme } = useAppTheme();
  const { source, face } = crewArt[character];
  const picture = size * AVATAR_ZOOM;
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: 'hidden',
        backgroundColor: crewTints[colorScheme][character]
      }}
    >
      <Image
        accessible={false}
        source={source}
        resizeMode="contain"
        style={{
          position: 'absolute',
          width: picture,
          height: picture,
          left: size / 2 - face.x * picture,
          top: size / 2 - face.y * picture
        }}
      />
    </View>
  );
}
