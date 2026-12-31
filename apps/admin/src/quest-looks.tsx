import type { QuestMascot, StaffQuest } from '@runsphere/contracts';
import { questPictureUrl } from './api.js';
import { ConfirmButton, EmptyState, Section, StatusTag } from './ui/index.js';

export const MASCOT_NAMES: Readonly<Record<QuestMascot, string>> = {
  rho: 'Rho',
  mira: 'Mira',
  coda: 'Coda',
  bram: 'Bram',
  zuri: 'Zuri',
  kavi: 'Kavi'
};

export interface QuestLooksProps {
  quests: readonly StaffQuest[];
  loading: boolean;
  onPicture: (quest: StaffQuest, file: File) => void;
  onRemovePicture: (quest: StaffQuest) => void;
  onMascot: (quest: StaffQuest, mascot: QuestMascot | null) => void;
}

/**
 * Each quest's picture and mascot (ADR-0037). The preview is cropped as the app
 * crops it, so staff see what runners will.
 */
export function QuestLooks({
  quests,
  loading,
  onPicture,
  onRemovePicture,
  onMascot
}: QuestLooksProps) {
  return (
    <Section
      title="Pictures and mascots"
      description="What runners see on each quest’s card. Use a wide picture of the place, with the landmark on the left: the mascot stands on the right and the name sits along the bottom. Only use pictures TURFR may show."
    >
      {quests.length === 0 ? (
        <EmptyState title={loading ? 'Loading…' : 'No quests yet. Import reviewed quests first.'} />
      ) : (
        <ul className="rs-looks">
          {quests.map((quest) => (
            <li key={quest.id} className="rs-look">
              <div className="rs-look__picture">
                {quest.picturePath ? (
                  <img
                    src={questPictureUrl(quest.picturePath)}
                    alt={`Picture for ${quest.title}`}
                  />
                ) : (
                  <span>No picture. The app shows one of its own.</span>
                )}
              </div>
              <h3 className="rs-look__title">
                {quest.title}{' '}
                {quest.published ? null : <StatusTag tone="warning">unpublished</StatusTag>}
              </h3>
              <select
                aria-label={`Mascot for ${quest.title}`}
                value={quest.mascot ?? ''}
                disabled={loading}
                onChange={(event) =>
                  onMascot(quest, (event.target.value || null) as QuestMascot | null)
                }
              >
                <option value="">Mascot: the app picks</option>
                {Object.entries(MASCOT_NAMES).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </select>
              <div className="rs-look__actions">
                {/* The label is the button: a file input can't be styled as one. */}
                <label className="rs-btn rs-btn--secondary" aria-disabled={loading || undefined}>
                  {quest.picturePath ? 'Change picture' : 'Add picture'}
                  <input
                    type="file"
                    className="rs-visually-hidden"
                    aria-label={`${quest.picturePath ? 'Change' : 'Add'} the picture for ${quest.title}`}
                    accept="image/jpeg,image/png,image/webp"
                    disabled={loading}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      // Cleared, so choosing the same file again still counts.
                      event.target.value = '';
                      if (file) onPicture(quest, file);
                    }}
                  />
                </label>
                {quest.picturePath ? (
                  <ConfirmButton
                    variant="ghost"
                    disabled={loading}
                    title={`Remove the picture for ${quest.title}?`}
                    description="Runners will see one of the app’s own pictures instead."
                    confirmLabel="Remove picture"
                    danger
                    onConfirm={() => onRemovePicture(quest)}
                  >
                    Remove
                  </ConfirmButton>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
