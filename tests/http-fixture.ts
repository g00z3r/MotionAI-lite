import { join } from 'node:path';
import { openAcademicClock } from '../server/core/academicClock';
import { openStore } from '../server/core/store';

export async function legacyHttpFixture(directory: string, port: number) {
  const demoDb = join(directory, 'fixture', 'db.json');
  const controlPath = join(directory, 'clock.json');
  const {today, profile} = (await openStore(demoDb)).read();
  const clock = await openAcademicClock(controlPath);
  await clock.change({mode:'simulation',date:today,time:'09:00'},profile.timezone);
  return { ...process.env, PORT:String(port), DB_PATH:join(directory,'real','db.json'), UPLOAD_DIR:join(directory,'real','uploads'),
    MOTION_DEMO:'1', MOTION_DEMO_DB_PATH:demoDb, MOTION_CLOCK_PATH:controlPath, MOTION_AI:'off' };
}
