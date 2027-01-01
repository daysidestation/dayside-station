import { Skeleton, SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';

export function VideoCallShape() {
  return <div className="videocall-tv__local-panel" aria-hidden="true" style={{ width: '100%', height: '100%' }}>
    <Skeleton height="100%" radius="0" />
  </div>;
}

export function ScreenViewShape() {
  return <div aria-hidden="true" style={{ width: '100%', height: '100%' }}>
    <Skeleton height="90%" radius="0" />
    <SkeletonText center width="18ch" />
  </div>;
}
