// Fixed drawing geometry shared by each chart and its loading shape.
export const MAP_WIDTH = 720;
export const MAP_HEIGHT = 320;
export const TREND_HEIGHT = 150;
export const CELL_SIZE = 12;
export const GAP = 2;
export const DAYS_IN_WEEK = 7;
export const heatmapSize = n => n * (CELL_SIZE + GAP) + GAP;
