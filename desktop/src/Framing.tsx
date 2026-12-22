import { ScanLine } from 'lucide-react';
import { type RefObject, useState } from 'react';

type Props = {
  video: RefObject<HTMLVideoElement | null>;
  playing: boolean;
};

export default function Framing({ video, playing }: Props) {
  const [result, setResult] = useState('');
  const [running, setRunning] = useState(false);

  async function checkFraming() {
    const element = video.current;
    if (!element) return;
    if (!element.paused) {
      setResult('Pause the video on a frame you want to check.');
      return;
    }
    if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !element.videoWidth) {
      setResult('Wait until the video frame is visible, then try again.');
      return;
    }

    const frame = document.createElement('canvas');
    const scale = Math.min(1, 960 / Math.max(element.videoWidth, element.videoHeight));
    frame.width = Math.round(element.videoWidth * scale);
    frame.height = Math.round(element.videoHeight * scale);
    const context = frame.getContext('2d');
    if (!context) {
      setResult('The framing check could not read this video frame.');
      return;
    }
    context.drawImage(element, 0, 0, frame.width, frame.height);

    setRunning(true);
    setResult('Checking the paused frame…');
    try {
      const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
      const assets = await FilesetResolver.forVisionTasks('/vision');
      const landmarker = await PoseLandmarker.createFromOptions(assets, {
        baseOptions: { modelAssetPath: '/vision/pose.task' },
        runningMode: 'IMAGE',
        numPoses: 1,
      });
      try {
        const pose = landmarker.detect(frame).landmarks[0];
        const left = pose?.[11];
        const right = pose?.[12];
        if (!left || !right || left.visibility < 0.6 || right.visibility < 0.6) {
          setResult('The check could not locate both shoulders. Try a frame where both shoulders are in view.');
          return;
        }
        const midpoint = (left.x + right.x) / 2;
        const center = midpoint < .42 ? 'left of center' : midpoint > .58 ? 'right of center' : 'near the center';
        const nearEdge = Math.min(left.x, right.x) < .08 || Math.max(left.x, right.x) > .92;
        const position = `Your shoulders appear ${center} in this frame.`;
        const suggestion = nearEdge ? ' Move the camera back a little to leave space at both sides.'
          : center !== 'near the center' ? ' If you want a centered shot, reposition the camera so both sides have similar space.' : '';
        setResult(position + suggestion);
      } finally {
        landmarker.close();
      }
    } catch {
      setResult('The local framing check could not run. You can still review the video.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="review-framing">
      <button type="button" onClick={checkFraming} disabled={running || playing}><ScanLine size={16} /> Check framing</button>
      <p className="review-muted" role="status">{result || (playing ? 'Pause on the frame you want to check.' : 'Checks shoulder position in the paused frame on this device.')}</p>
    </div>
  );
}
