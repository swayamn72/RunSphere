import type { StaffQuest } from '@runsphere/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AREAS, permittedAreas } from './areas.js';
import { QuestLooks } from './quest-looks.js';
import { sentSize } from './quest-picture.js';
import { QuestsArea, limitLabel, parseLimit } from './quests-area.js';

const quest = (overrides: Partial<StaffQuest> = {}): StaffQuest => ({
  id: '00000000-0000-4000-8000-000000000001',
  title: 'River Bend Run',
  checkpointCount: 4,
  estimatedActiveMinutes: 14,
  timeLimitMinutes: null,
  published: true,
  picturePath: null,
  mascot: null,
  ...overrides
});

describe('Quests area', () => {
  it('opens for a season operator or admin, matching /v1/staff/quests', () => {
    const area = AREAS.find((definition) => definition.key === 'quests');
    expect(area?.unbuiltReason).toBeUndefined();
    expect(permittedAreas(['season_operator']).map((a) => a.key)).toContain('quests');
    expect(permittedAreas(['admin']).map((a) => a.key)).toContain('quests');
    expect(permittedAreas(['moderator']).map((a) => a.key)).not.toContain('quests');
  });

  it('reads a typed limit: blank clears it, 1 to 600 whole minutes, nothing else', () => {
    expect(parseLimit('')).toBeNull();
    expect(parseLimit(' 25 ')).toBe(25);
    expect(parseLimit('0')).toBeUndefined();
    expect(parseLimit('601')).toBeUndefined();
    expect(parseLimit('12.5')).toBeUndefined();
    expect(parseLimit('abc')).toBeUndefined();
  });

  it('lists each quest with its current limit', () => {
    const html = renderToStaticMarkup(
      <QuestsArea
        quests={[
          quest(),
          quest({ id: 'b', title: 'Kurla Loop', timeLimitMinutes: 20, published: false })
        ]}
        loading={false}
        onSetLimit={() => undefined}
      />
    );
    expect(html).toContain('River Bend Run');
    expect(html).toContain('No limit');
    expect(html).toContain('20 min');
    expect(html).toContain('unpublished');
    expect(limitLabel(quest({ timeLimitMinutes: 45 }))).toBe('45 min');
  });

  it('shows each quest’s picture and mascot, and what there is to change', () => {
    const html = renderToStaticMarkup(
      <QuestLooks
        quests={[
          quest({ picturePath: '/v1/quests/q/picture/abc', mascot: 'zuri' }),
          quest({ id: 'b', title: 'Kurla Loop' })
        ]}
        loading={false}
        onPicture={() => undefined}
        onRemovePicture={() => undefined}
        onMascot={() => undefined}
      />
    );
    expect(html).toMatch(/src="[^"]+\/v1\/quests\/q\/picture\/abc"/);
    expect(html).toContain('<option value="zuri" selected="">Zuri</option>');
    expect(html).toContain('Change the picture for River Bend Run');
    expect(html).toContain('Add the picture for Kurla Loop');
    expect(html.match(/>Remove</g)).toHaveLength(1);
  });

  it('shrinks a large picture and never enlarges a small one', () => {
    expect(sentSize(4000, 3000)).toEqual({ width: 1400, height: 1050 });
    expect(sentSize(900, 600)).toEqual({ width: 900, height: 600 });
  });

  it('says so when there are no quests', () => {
    const html = renderToStaticMarkup(
      <QuestsArea quests={[]} loading={false} onSetLimit={() => undefined} />
    );
    expect(html).toContain('No quests yet');
  });
});
