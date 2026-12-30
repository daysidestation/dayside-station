import { SkeletonText } from "../../../../../frontend/src/lib/ui/Skeleton.jsx";
import "./Upcoming.scss";

const middle = { display: "flex", justifyContent: "center" };

/** The next event beside the list of later ones, in the panels the calendar fills. */
export function UpcomingShape() {
  return (
    <div className="upcoming" aria-hidden="true">
      <div className="main-panel">
        <div className="main-panel-items">
          <div className="main-panel-item noslide grey">
            <h2 style={middle}><SkeletonText width="50%" /></h2>
            <h3 style={middle}><SkeletonText width="35%" /></h3>
            <p><SkeletonText width="80%" /><SkeletonText width="55%" /></p>
          </div>
        </div>
      </div>
      <div className="list-panel">
        <div className="list-panel-items">
          {["70%", "85%", "60%", "75%", "65%", "80%"].map((width, i) => (
            <div key={i} className="list-panel-item noslide list-item grey"><SkeletonText width={width} /></div>
          ))}
        </div>
      </div>
    </div>
  );
}
