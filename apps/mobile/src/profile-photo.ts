/** Opens the system library for one image and makes a small JPEG thumbnail. */
export async function chooseProfilePhoto(): Promise<string | undefined> {
  const { launchImageLibraryAsync } = await import('expo-image-picker');
  const result = await launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1]
  });
  if (result.canceled) return undefined;

  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const image = result.assets[0]!;
  const context = ImageManipulator.manipulate(image.uri);
  const size = 320;
  context.resize(image.width >= image.height ? { width: size } : { height: size });
  const rendered = await context.renderAsync();
  const thumbnail = await rendered.saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.7,
    base64: true
  });
  return thumbnail.base64;
}
