import { profileConfig, validateWorkspacePaths } from './workspacePaths';
import { openAcademicClock, simulationStart } from './academicClock';
import { emptyProfile } from './seed';
import { openStore } from './store';
import { ServiceError } from './errors';

export async function openWorkspace() {
  const { realDb, realUploads, demoDb, demoUploads, controlPath } = profileConfig();
  if (controlPath) validateWorkspacePaths(realDb, realUploads, demoDb, demoUploads, controlPath);
  const clock = await openAcademicClock(controlPath);
  const real = await openStore(realDb, {
    uploadDirectory: realUploads,
    seed: () => emptyProfile(Date.now(), process.env.MOTION_PROFILE_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone),
    clock: zone => clock.snapshot(zone, 'real')
  });
  const demo = controlPath ? await openStore(demoDb, {
    uploadDirectory: demoUploads,
    seed: () => emptyProfile(Date.parse(clock.snapshot(simulationStart.zone, 'simulation').instant), simulationStart.zone),
    clock: zone => clock.snapshot(zone, 'simulation')
  }) : undefined;
  const current = () => clock.mode() === 'simulation' && demo ? demo : real;
  return {
    clock,
    simulationZone: () => demo?.read().profile.timezone || simulationStart.zone,
    read: () => current().read(),
    scope(semesterId?: string, clockKey?: string) {
      const store = current();
      const start = store.read().clock!;
      if (clockKey && clockKey !== start.key)
        throw new ServiceError('CLOCK_CHANGED', 'The application clock changed. Refresh before continuing.');
      const check = () => {
        if (current() !== store || clock.snapshot(start.zone).key !== start.key)
          throw new ServiceError('CLOCK_CHANGED', 'The application clock changed. Refresh before continuing.');
      };
      return store.scope(semesterId, check);
    }
  };
}
