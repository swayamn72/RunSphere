import { ActionSheetIOS } from 'react-native';
import type { Choices } from './native-choices';

/** iPhone's action sheet, with the current choice ticked. */
export const openNativeChoices = ({
  title,
  labels,
  selected,
  scheme,
  onChoose
}: Choices): boolean => {
  const cancel = labels.length;
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title,
      options: [...labels.map((label, at) => (at === selected ? `✓ ${label}` : label)), 'Cancel'],
      cancelButtonIndex: cancel,
      userInterfaceStyle: scheme
    },
    (index) => {
      if (index !== cancel && index !== selected) onChoose(index);
    }
  );
  return true;
};
