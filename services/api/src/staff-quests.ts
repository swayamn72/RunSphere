import type { QuestMascot, StaffQuest } from '@runsphere/contracts';
import type { Database } from '@runsphere/db';

interface StaffQuestRow {
  id: string;
  title: string;
  estimated_active_minutes: number;
  time_limit_minutes: number | null;
  published: boolean;
  checkpoint_count: string;
  mascot: QuestMascot | null;
  picture_sha256: string | null;
}

/**
 * Where a quest's picture is read from. The hash makes each picture its own
 * address, so a phone can keep one for good and a new one shows at once.
 */
export const questPicturePath = (questId: string, sha256: string): string =>
  `/v1/quests/${questId}/picture/${sha256}`;

const select = (where: string, order: string): string => `SELECT quest.id, quest.title,
     quest.estimated_active_minutes, quest.time_limit_minutes,
     (quest.published_at IS NOT NULL AND quest.unpublished_at IS NULL) AS published,
     count(link.checkpoint_id)::text AS checkpoint_count, look.mascot, look.picture_sha256
   FROM quest_versions quest
   LEFT JOIN quest_version_checkpoints link ON link.quest_version_id = quest.id
   LEFT JOIN quest_looks look ON look.quest_key = quest.quest_key
   ${where}
   GROUP BY quest.id, look.mascot, look.picture_sha256
   ${order}`;

const staffQuestFrom = (row: StaffQuestRow): StaffQuest => ({
  id: row.id,
  title: row.title,
  checkpointCount: Number(row.checkpoint_count),
  estimatedActiveMinutes: Number(row.estimated_active_minutes),
  timeLimitMinutes: row.time_limit_minutes,
  published: row.published,
  mascot: row.mascot,
  picturePath: row.picture_sha256 ? questPicturePath(row.id, row.picture_sha256) : null
});

/** Every quest for the console, published or not. */
export const listStaffQuests = async (database: Database): Promise<StaffQuest[]> => {
  const rows = await database.query<StaffQuestRow>(
    select('', 'ORDER BY quest.published_at DESC NULLS LAST, quest.title LIMIT 200')
  );
  return rows.rows.map(staffQuestFrom);
};

export const readStaffQuest = async (
  database: Database,
  questId: string
): Promise<StaffQuest | undefined> => {
  const rows = await database.query<StaffQuestRow>(select('WHERE quest.id = $1', ''), [questId]);
  return rows.rows[0] ? staffQuestFrom(rows.rows[0]) : undefined;
};
