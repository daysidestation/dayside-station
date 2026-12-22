import React, { useCallback, useState } from 'react';
import '@mantine/core/styles.css';
import '../../../frontend/src/styles/utilities.scss';
import '../../../__app_modules/learning/school/browser/School.scss';
import '../../../__app_modules/learning/school/browser/teacher/Teacher.scss';
import { createRoot } from 'react-dom/client';
import { SchoolActivityFrame } from '../../../__app_modules/learning/school/browser/portal/SchoolActivityFrame.jsx';
import { SchoolSurfaceProvider } from '../../../__app_modules/learning/school/browser/portal/SchoolSurface.jsx';
import { SchoolProfileProvider } from '../../../__app_modules/learning/school/browser/identity/SchoolProfileContext.jsx';
import LearningCatalogBrowser from '../../../__app_modules/learning/school/browser/catalog/LearningCatalogBrowser.jsx';
import LearningContentReader from '../../../__app_modules/learning/school/browser/catalog/LearningContentReader.jsx';
import { MediaLessonScreen } from '../../../__app_modules/learning/school/browser/lesson/MediaLessonScreen.jsx';
import { ScreenOverlayProvider } from '../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { SessionInspector } from '../../../__app_modules/learning/school/browser/teacher/WorkspaceViews.jsx';
import { TeacherProfileProvider } from '../../../__app_modules/learning/school/browser/teacher/TeacherProfileContext.jsx';
function Learner() {
  const [active,setActive]=useState(null),[resume,setResume]=useState(null);
  const onResume=useCallback(()=>setResume(null),[]);
  return <SchoolSurfaceProvider><SchoolProfileProvider><ScreenOverlayProvider>
    {active ? <LearningContentReader module={active.module} onExit={()=>setActive(null)}/>
      : <LearningCatalogBrowser surfaceId="screen-browser" resumeLesson={resume} onResume={onResume} onLaunch={launch=>{setResume(launch.learning);setActive(launch)}}/>}
    <MediaLessonScreen location="fixture" checkpointCelebrateMs={1200} lessonCelebrateMs={1200}/>
  </ScreenOverlayProvider></SchoolProfileProvider></SchoolSurfaceProvider>;
}
function Teacher(){return <SchoolSurfaceProvider surfaceId="teacher" density="compact"><TeacherProfileProvider><div className="teacher-console-page"><SchoolActivityFrame className="teacher-console teacher-workspace"><div className="teacher-workspace__main"><main className="teacher-console__body"><SessionInspector learnerId="learner-a" sessionId="ses_fixture" kids={[{id:'learner-a',name:'Fixture Learner'}]} onBack={()=>{}}/></main></div></SchoolActivityFrame></div></TeacherProfileProvider></SchoolSurfaceProvider>}
createRoot(document.getElementById('root')).render(location.pathname==='/teacher'?<Teacher/>:<Learner/>);
