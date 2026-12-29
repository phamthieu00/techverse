import { useCallback } from 'react';
import { amount, Pixels, signed } from '../../bench';
import type { Img } from './image';

/** `light`: a picture, dark to light. `amount`: how much, from nothing to a bright blue. `signed`: pink below zero, blue above. */
export type Look = 'light' | 'amount' | 'signed';

const DARK = [9, 13, 38] as const;
const LIGHT = [240, 242, 255] as const;

function colour(look: Look, value: number): readonly [number, number, number] {
  if (look === 'amount') return amount(value);
  if (look === 'signed') return signed(value);
  const share = Math.min(1, Math.max(0, value));
  return [DARK[0] + (LIGHT[0] - DARK[0]) * share, DARK[1] + (LIGHT[1] - DARK[1]) * share, DARK[2] + (LIGHT[2] - DARK[2]) * share];
}

interface PictureProps {
  img: Img;
  label: string;
  look?: Look;
  /** The value drawn at full strength; 1 for a picture. */
  scale?: number;
  className?: string;
}

/** A small picture or feature map, one sharp square per value. */
export function Picture({ img, label, look = 'light', scale = 1, className = 'w-full rounded-lg' }: PictureProps) {
  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      const image = context.createImageData(img.w, img.h);
      img.data.forEach((value, index) => {
        const [r, g, b] = colour(look, value / scale);
        image.data.set([r, g, b, 255], index * 4);
      });
      context.putImageData(image, 0, 0);
    },
    [img, look, scale],
  );
  return <Pixels label={label} width={img.w} height={img.h} paint={paint} className={`h-auto ${className}`} />;
}
