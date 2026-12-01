import type { ServiceName } from '../../../../shared/services';
export interface Capability {
    service: ServiceName;
    label: string;
    fields: Record<string, string>;
    consequential?: boolean;
}
// The same catalog drives slot questions, validation, execution and the coverage test.
export const capabilities: Record<string, Capability> = {
    inspectDocument: {service:'inspectDocument',label:'Read requirements, rubric, policies or answers from a saved academic PDF',fields:{id:'Which course document should I read?'}},
    syllabus: {service:'confirmSyllabus',label:'Confirm reviewed syllabus',fields:{},consequential:true},
    academicActivity:{service:'saveAcademicActivity',label:'Save academic activity',fields:{}},
    editAcademicActivity:{service:'editAcademicActivity',label:'Edit academic activity',fields:{id:'Which class or academic activity?',scope:'Should this affect just that occurrence, future occurrences, or all remaining occurrences?',date:'Which occurrence date should the change start from?'}},
    attendance:{service:'attendAcademicOpportunity',label:'Attend academic opportunity',fields:{}},
    course: { service: 'saveCourse', label: 'Save course', fields: { code: 'What is the course code?', name: 'What is the course name?', color: 'What color should it use? Give a hex color, such as #3366cc.', difficulty: 'How difficult is it, from 1 to 5?', confidence: 'How confident do you feel, from 1 to 5?', targetGrade: 'What percentage are you aiming for?' } },
    assessment: { service: 'saveAssessment', label: 'Save assessment', fields: { courseId: 'Which course is it for?', title: 'What is the assessment called?', dueDate: 'When is it due?', weightPercent: 'What percentage of the course grade is it worth?' } },
    profile: { service: 'updateStudentProfile', label: 'Update preferences', fields: {} },
    semester: { service: 'createSemester', label: 'Create semester', fields: { label: 'What should the semester be called?', start: 'When does it start? Include the year.', end: 'When does it end? Include the year.' } },
    editSemester: { service: 'updateSemester', label: 'Update semester', fields: { label: 'What should the semester be called?', start: 'When does it start? Include the year.', end: 'When does it end? Include the year.' }, consequential: true },
    selectSemester: { service: 'selectSemester', label: 'Switch semester', fields: { id: 'Which semester would you like to use?' }, consequential: true },
    document: { service: 'saveDocument', label: 'Save document', fields: { courseId: 'Which course is this document for?', title: 'What should the document be called?', filename: 'Attach the document using the file button.', base64: 'Attach the document using the file button.' } },
    removeDocument: { service: 'removeDocument', label: 'Remove document', fields: { id: 'Which document do you want to remove?' }, consequential: true },
    grade: { service: 'recordGrade', label: 'Record grade', fields: { assessmentId: 'Which assessment was graded?', gradePercent: 'What percentage did you receive?' } },
    goal: { service: 'updateAcademicGoal', label: 'Update goal', fields: { goalId: 'Which course goal do you mean?', change: 'Would you like to change the target percentage, weekly study time, or study days?' } },
    generate: { service: 'generateSemesterPlan', label: 'Generate plan', fields: { start: 'When should planning start?', end: 'When should planning end?' } },
    commitment: { service: 'addCommitment', label: 'Add commitment', fields: { title: 'What is the commitment called?', start: 'Which day and start time?', end: 'What time does it end?' } },
    editCommitment: { service: 'editCommitment', label: 'Update commitment', fields: { id: 'Which commitment?', title: 'What is it called?', start: 'When does it start?', end: 'When does it end?' } },
    availability: { service: 'updateAvailability', label: 'Update availability', fields: { availability: 'Which weekdays and time range can you study?' } },
    log: { service: 'logStudySession', label: 'Record study', fields: { sessionId: 'Which study session?', actualMinutes: 'How many minutes did you actually study?', status: 'Was it completed or missed?' } },
    checkin: { service: 'submitCheckIn', label: 'Save check-in', fields: { date: 'Which date?', confidence: 'Which course and confidence from 1 to 5?', note: 'Anything to add?', reports: 'Which sessions did you complete or miss?' } },
    preview: { service: 'previewScheduleChanges', label: 'Propose schedule', fields: { reason: 'What would you like to change?' } },
    apply: { service: 'applyScheduleChanges', label: 'Apply plan', fields: { proposalId: 'Which proposal?', approved: 'Do you approve these changes?' }, consequential: true }
};
