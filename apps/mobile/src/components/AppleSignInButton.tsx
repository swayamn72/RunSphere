export interface AppleSignInButtonProps {
  onPress: () => void;
  disabled?: boolean;
}

/** Apple's button exists only on iPhone (`AppleSignInButton.ios.tsx`). */
export function AppleSignInButton(_props: AppleSignInButtonProps) {
  return null;
}
