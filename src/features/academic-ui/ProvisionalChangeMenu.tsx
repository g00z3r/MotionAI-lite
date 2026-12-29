import { displayCourseCode } from '../../../shared/courseIdentity';
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BlockRecommendation, StudentContext } from '../../../shared/types';
import { services } from '../../api';

export type ChangeSelection =
  | { kind: 'task'; rec: BlockRecommendation }
  | { kind: 'general' };

export function ProvisionalChangeMenu({
  s,
  sessionId,
  date,
  durationMinutes,
  isGeneral,
  alignLeft,
  openUpward,
  onSelect,
  onDismiss,
  onClose
}: {
  s: StudentContext;
  sessionId: string;
  date: string;
  durationMinutes: number;
  isGeneral: boolean;
  alignLeft?: boolean;
  openUpward?: boolean;
  onSelect: (selection: ChangeSelection) => void;
  onDismiss: () => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  const recs = useQuery({
    queryKey: ['provisional-contenders', s.semester.id, s.revision, sessionId, date, durationMinutes],
    queryFn: () => services.getBlockRecommendations({ date, durationMinutes, excludeSessionId: sessionId }),
    staleTime: 10_000
  });

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const items = recs.data ?? [];
  const assessments = items.filter(r => !!r.assessmentId);
  const courses = items.filter(r => !r.assessmentId);

  return (
    <div
      ref={menuRef}
      className={'provisional-menu' + (alignLeft ? ' align-left' : '') + (openUpward ? ' open-upward' : '')}
      role="menu"
      aria-label="Alternative study options"
      onClick={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
    >
      {recs.isPending && <div className="provisional-menu-empty">Finding alternatives…</div>}
      {!recs.isPending && assessments.length > 0 && (
        <div className="provisional-menu-group">
          <div className="provisional-menu-heading">Assessments</div>
          {assessments.slice(0, 4).map(rec => (
            <button
              key={rec.courseId + ':' + rec.assessmentId}
              type="button"
              role="menuitem"
              className="provisional-menu-item"
              onClick={() => onSelect({ kind: 'task', rec })}
            >
              <span className="provisional-menu-title">
                <strong>{displayCourseCode(rec.courseCode)}</strong> {rec.title}
              </span>
              <small>{rec.reason}</small>
            </button>
          ))}
        </div>
      )}
      {!recs.isPending && courses.length > 0 && (
        <div className="provisional-menu-group">
          <div className="provisional-menu-heading">Courses</div>
          {courses.slice(0, 3).map(rec => (
            <button
              key={rec.courseId + ':course'}
              type="button"
              role="menuitem"
              className="provisional-menu-item"
              onClick={() => onSelect({ kind: 'task', rec })}
            >
              <span className="provisional-menu-title">
                <strong>{displayCourseCode(rec.courseCode)}</strong> {rec.title}
              </span>
              <small>{rec.reason}</small>
            </button>
          ))}
        </div>
      )}
      {!isGeneral && (
        <div className="provisional-menu-group">
          <button
            type="button"
            role="menuitem"
            className="provisional-menu-item"
            onClick={() => onSelect({ kind: 'general' })}
          >
            <span className="provisional-menu-title">General study time</span>
            <small>Keep this slot open for any course</small>
          </button>
        </div>
      )}
      <div className="provisional-menu-footer">
        <button
          type="button"
          role="menuitem"
          className="provisional-menu-item is-dismiss"
          onClick={onDismiss}
        >
          Dismiss suggestion
        </button>
      </div>
    </div>
  );
}
