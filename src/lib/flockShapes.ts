// Small shapes for falling and floating pictures, for people who have no
// picture of their own at hand.
import { mixColor as mix } from './iconMaker';

export type ShapeId = 'petal' | 'snow' | 'star' | 'leaf' | 'bubble' | 'heart';
export const FLOCK_SHAPES: { id: ShapeId; label: string; color: string }[] = [
  { id: 'petal', label: 'Petals', color: '#ffb3c7' },
  { id: 'snow', label: 'Snow', color: '#ffffff' },
  { id: 'star', label: 'Stars', color: '#ffe9a8' },
  { id: 'leaf', label: 'Leaves', color: '#f0a04b' },
  { id: 'bubble', label: 'Bubbles', color: '#bfe8ff' },
  { id: 'heart', label: 'Hearts', color: '#ff6f91' },
];

/** Draw a shape into a square of `s` pixels. */
export function paintShape(g: CanvasRenderingContext2D, s: number, id: ShapeId, color: string) {
  const light = mix(color, '#ffffff', 0.55);
  const dark = mix(color, '#2a1030', 0.25);
  g.save();
  g.scale(s / 100, s / 100);
  if (id === 'snow') {
    const soft = g.createRadialGradient(50, 50, 4, 50, 50, 48);
    soft.addColorStop(0, color);
    soft.addColorStop(0.35, `${color}d0`);
    soft.addColorStop(1, `${color}00`);
    g.fillStyle = soft;
    g.fillRect(0, 0, 100, 100);
  } else if (id === 'star') {
    const glow = g.createRadialGradient(50, 50, 2, 50, 50, 50);
    glow.addColorStop(0, `${color}aa`);
    glow.addColorStop(1, `${color}00`);
    g.fillStyle = glow;
    g.fillRect(0, 0, 100, 100);
    g.fillStyle = light;
    g.fill(new Path2D('M50 4 Q54 46 96 50 Q54 54 50 96 Q46 54 4 50 Q46 46 50 4Z'));
  } else if (id === 'bubble') {
    const skin = g.createRadialGradient(50, 50, 26, 50, 50, 46);
    skin.addColorStop(0, `${color}10`);
    skin.addColorStop(0.85, `${color}66`);
    skin.addColorStop(1, `${light}f0`);
    g.fillStyle = skin;
    g.beginPath();
    g.arc(50, 50, 46, 0, 7);
    g.fill();
    g.fillStyle = '#ffffffd0';
    g.beginPath();
    g.ellipse(33, 30, 11, 6, -0.7, 0, 7);
    g.fill();
  } else {
    const body = g.createLinearGradient(20, 5, 75, 95);
    body.addColorStop(0, light);
    body.addColorStop(0.55, color);
    body.addColorStop(1, dark);
    g.fillStyle = body;
    if (id === 'petal') {
      g.fill(new Path2D('M52 4 C82 18 92 52 74 78 C64 92 50 96 44 96 C20 82 10 50 26 24 C32 14 40 8 45 10 C49 12 48 6 52 4Z'));
      g.strokeStyle = `${dark}66`;
      g.lineWidth = 1.6;
      g.stroke(new Path2D('M46 92 C44 66 46 42 52 22'));
    } else if (id === 'leaf') {
      g.fill(new Path2D('M88 8 C92 50 74 84 28 82 C18 82 14 78 14 72 C12 30 46 10 88 8Z'));
      g.strokeStyle = `${dark}aa`;
      g.lineWidth = 2.4;
      g.lineCap = 'round';
      g.stroke(new Path2D('M8 94 C28 68 50 44 80 18 M40 58 L40 38 M40 58 L62 60 M56 41 L56 27 M56 41 L74 41'));
    } else g.fill(new Path2D('M50 90 C20 66 6 50 6 32 C6 17 17 8 29 8 C39 8 46 13 50 22 C54 13 61 8 71 8 C83 8 94 17 94 32 C94 50 80 66 50 90Z'));
  }
  g.restore();
}
