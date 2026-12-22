import { useDeviceActivity } from '../../../../../../__capabilities/screen-host/browser/publishers.mjs';
import BaseWebcam from "../../../Input/Webcam.jsx";
import "./Webcam.scss";

export default function WebcamApp(props) {
  useDeviceActivity({schema:'camera.live',focused:true,payload:{feedId:'local'}});
  return <BaseWebcam {...props} />;
}
