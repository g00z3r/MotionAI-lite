interface DesktopCourse {
  id: string;
  name: string;
  code?: string;
  inTerm: boolean;
  upcoming?: boolean;
  otherTerm?: boolean;
  recentActivity?: boolean;
  term?: string;
}

interface DesktopCatalog {
  origin: string;
  courses: DesktopCourse[];
  notice?: string;
  canWatch?: boolean;
}

export interface MotionDesktop {
  openSchool(url: string, code?: string): Promise<void>;
  findCourses(code: string): Promise<DesktopCatalog>;
  onCoursesDiscovered?(listener: (payload: { code: string; catalog: DesktopCatalog }) => void): () => void;
  checkSchoolConnections?(): Promise<void>;
  scanCourses(ids: string[], materials: boolean, grades: boolean, watch: boolean): Promise<void>;
  openConsent(url: string): Promise<void>;
  windowCommand?(command: 'larger' | 'smaller' | 'reset' | 'fullscreen'): Promise<void>;
}

export const motionDesktop = (window as Window & { motionDesktop?: MotionDesktop }).motionDesktop;
export type { DesktopCatalog };
