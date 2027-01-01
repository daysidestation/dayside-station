import { Skeleton, SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';

export function WebcamShape() {
  return <div aria-hidden="true" className="webcam-app" style={{ height: '100%' }}><Skeleton height="100%" /></div>;
}

export function KeyTestShape() {
  return <div aria-hidden="true" className="keytest-app"><SkeletonText width="12ch" center /><Skeleton height="5em" width="10ch" /></div>;
}

export function GlympseShape() {
  return <div aria-hidden="true" className="glympse-app" style={{ height: '100%' }}><Skeleton height="100%" radius="0" /></div>;
}

export function WebSocketShape() {
  return <div aria-hidden="true" className="websocket-app"><SkeletonText width="16ch" /><Skeleton height="2em" /><SkeletonText /></div>;
}
