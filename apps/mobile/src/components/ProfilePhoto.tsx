import { Image, StyleSheet } from 'react-native';
import { radius } from '@runsphere/ui';

export function ProfilePhoto({ photo }: { photo: string }) {
  return (
    <Image
      accessible={false}
      source={{ uri: `data:image/jpeg;base64,${photo}` }}
      style={[
        StyleSheet.absoluteFill,
        { width: '100%', height: '100%', borderRadius: radius.pill }
      ]}
    />
  );
}
