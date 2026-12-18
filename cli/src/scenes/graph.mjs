import { renderBoard } from './sketch-board.mjs';

/** Hand-drawn board (see sketch-board.mjs); the layout comes from compose (ctx.sketchLayout). */
export function render(scene, ctx) {
  return renderBoard(scene, ctx, ctx.sketchLayout);
}
