import Skeleton from '../../../lib/ui/Skeleton.jsx';

/** The whole window while its title is looked up. */
export function TitleWindowShape() {
  return <div className="title-window__shape" aria-hidden="true"><Skeleton height="100%" radius={0} /></div>;
}
