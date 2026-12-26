export interface Choices {
  readonly title: string;
  readonly labels: readonly string[];
  readonly selected: number;
  readonly onChoose: (index: number) => void;
}

/** True when the phone's own menu opened. Android has none, so screens show theirs. */
export const openNativeChoices = (_choices: Choices): boolean => false;
