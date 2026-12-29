import { instructionCards, instructionGuided } from '../application/InstructionPractice.mjs';
import { roomEvidence } from '../application/RoomEvidence.mjs';
import { schoolInstruction } from '../application/SchoolInstruction.mjs';

export function createSchoolInstruction({ householdId, learning, schoolLearningEvidence, awaitEvidence, schoolReads, schoolService, flashcardStudy }) {
  return schoolInstruction({ householdId, schoolReads, schoolService,
    lessons: learning.lessons, rooms: learning.assignedRooms(roomEvidence(schoolLearningEvidence, awaitEvidence)),
    evidence: schoolLearningEvidence,
    cards: flashcardStudy && instructionCards(flashcardStudy),
    guided: schoolReads?.guidedLessonService && instructionGuided(schoolReads.guidedLessonService),
  });
}
