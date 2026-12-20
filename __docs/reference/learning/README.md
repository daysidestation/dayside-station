# Learning

A child draws a seed, writes a question on an index card and presents it to the family.
A teacher can use the same published question in a graded session. The author supplies
the content. The host decides who can answer and what happens to the answer.

[A student teaches the family](student-lessons.md) walks through the printed packet,
phone import, School preparation, adult certification and dated TV presentation.

## Where to start

| I want to… | Open | What I get |
| --- | --- | --- |
| Print cards or a reusable placement sheet | Admin → Content → Lessons → Paper cards and narration | Letter PDFs with alignment marks for phone capture |
| Prepare a family lesson | SchoolApp → My lessons | Assigned drafts, feedback, rehearsal and submission |
| Schedule a presentation | Admin → Content → Agendas → Schedule a lesson | Certified revision, date, presenter and helper |
| Build or edit a lesson | `/admin/content/lessons` | Drafts, card import, narration, TV and tablet previews, source review and publication history |
| Present on a TV | `/app/lesson/<id>` or an Agenda Open item targeting `app:lesson/<id>` | A presenter-paced room with gamepad voting and an optional phone companion |
| Control an existing room by phone | Scan **Scan to host** on the TV | A pairing request the TV can approve for slides alone or for a participant |
| Teach an assigned lesson | `/school/teacher` → Assignments → Guided Lesson → **Workbook and live lessons** | A teacher starts a reviewed revision for one learner on screen or several learners with assigned controllers |
| Work independently in SchoolApp | The learner's assigned **Guided Lesson** activity | The workbook tutor, with hints, practice and progress for that learner |

**What the kiosk can launch.** SchoolApp opens the workbook tutor with a learner, course
and launch grant. The Teacher Console is a separate route. Its live lesson opens in the
teacher's browser. Adopting a published deck there does not add a self-service deck tile to
the learner kiosk. Opening the TV link on the same device starts a family room and earns
no School credit.

**What the PDF contains.** The print action creates paper for authoring. It does not
export the finished presentation as a slide handout. The tablet preview likewise shows
how a slide will render without creating an assigned learner session.

## Guides

- [Create, present and recover a lesson](lessons.md) covers the complete family and teacher workflows.
- [Paper cards and content references](paper.md) covers print layouts, capture, retakes, handwriting and source approval.
- [Architecture and session rules](architecture.md) follows a participant from launch through a vote, a handoff and a School record.
- [School Guided Lesson](../school/guided-lesson.md) explains the individual workbook format and mastery rules.
- [Household Agenda](../household/agenda.md) explains meeting attendance and presenter rotation.
