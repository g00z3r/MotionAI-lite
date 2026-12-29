interface DesktopCourse {
  id: string;
  name: string;
  code?: string;
  inTerm: boolean;
}

interface DesktopCatalog {
  origin: string;
  courses: DesktopCourse[];
  notice?: string;
  canWatch?: boolean;
}

export interface MotionDesktop {
  openSchool(url: string): Promise<void>;
  findCourses(code: string): Promise<DesktopCatalog>;
  scanCourses(ids: string[], materials: boolean, grades: boolean, watch: boolean): Promise<void>;
  openConsent(url: string): Promise<void>;
}

export const motionDesktop = (window as Window & { motionDesktop?: MotionDesktop }).motionDesktop;
export type { DesktopCatalog };
