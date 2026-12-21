export interface HourlyPerfRow {
  h: number;
  impr: number;
  clk: number;
  spd: number;
  ord: number;
  sal: number;
}

export interface WeekdayPerfRow {
  day: string;
  days: number;
  impr: number;
  clk: number;
  spd: number;
  ord: number;
  sal: number;
}

export const UP_1127_HOURLY: HourlyPerfRow[] = [
  { h: 0, impr: 300, clk: 0, spd: 0.0, ord: 0, sal: 0.0 },
  { h: 1, impr: 222, clk: 0, spd: 0.0, ord: 0, sal: 0.0 },
  { h: 2, impr: 202, clk: 0, spd: 0.0, ord: 0, sal: 0.0 },
  { h: 3, impr: 346, clk: 2, spd: 1.63, ord: 0, sal: 0.0 },
  { h: 4, impr: 578, clk: 2, spd: 1.77, ord: 0, sal: 0.0 },
  { h: 5, impr: 731, clk: 7, spd: 6.75, ord: 0, sal: 0.0 },
  { h: 6, impr: 1151, clk: 3, spd: 2.02, ord: 2, sal: 31.98 },
  { h: 7, impr: 1865, clk: 4, spd: 3.65, ord: 2, sal: 30.38 },
  { h: 8, impr: 2138, clk: 14, spd: 12.78, ord: 4, sal: 57.56 },
  { h: 9, impr: 2915, clk: 18, spd: 15.83, ord: 1, sal: 14.39 },
  { h: 10, impr: 3285, clk: 14, spd: 12.26, ord: 0, sal: 0.0 },
  { h: 11, impr: 3014, clk: 7, spd: 5.82, ord: 1, sal: 15.99 },
  { h: 12, impr: 2842, clk: 17, spd: 14.51, ord: 4, sal: 63.96 },
  { h: 13, impr: 3062, clk: 17, spd: 13.82, ord: 0, sal: 0.0 },
  { h: 14, impr: 3107, clk: 23, spd: 21.64, ord: 1, sal: 15.99 },
  { h: 15, impr: 2750, clk: 10, spd: 8.54, ord: 1, sal: 15.99 },
  { h: 16, impr: 3240, clk: 14, spd: 11.57, ord: 0, sal: 0.0 },
  { h: 17, impr: 3496, clk: 25, spd: 20.38, ord: 3, sal: 51.97 },
  { h: 18, impr: 2710, clk: 14, spd: 10.32, ord: 3, sal: 46.37 },
  { h: 19, impr: 3052, clk: 14, spd: 9.27, ord: 1, sal: 19.99 },
  { h: 20, impr: 3085, clk: 22, spd: 17.03, ord: 2, sal: 30.38 },
  { h: 21, impr: 1706, clk: 4, spd: 2.35, ord: 0, sal: 0.0 },
  { h: 22, impr: 168, clk: 0, spd: 0.0, ord: 0, sal: 0.0 },
  { h: 23, impr: 0, clk: 0, spd: 0.0, ord: 0, sal: 0.0 },
];

export const ALL_1127_HOURLY: HourlyPerfRow[] = [
  { h: 0, impr: 580, clk: 2, spd: 1.57, ord: 0, sal: 0.0 },
  { h: 1, impr: 398, clk: 3, spd: 2.71, ord: 1, sal: 15.99 },
  { h: 2, impr: 402, clk: 0, spd: 0.0, ord: 0, sal: 0.0 },
  { h: 3, impr: 638, clk: 5, spd: 3.92, ord: 0, sal: 0.0 },
  { h: 4, impr: 939, clk: 5, spd: 5.01, ord: 0, sal: 0.0 },
  { h: 5, impr: 1259, clk: 13, spd: 12.32, ord: 0, sal: 0.0 },
  { h: 6, impr: 3432, clk: 18, spd: 18.35, ord: 3, sal: 51.97 },
  { h: 7, impr: 4829, clk: 25, spd: 25.65, ord: 6, sal: 106.34 },
  { h: 8, impr: 5437, clk: 42, spd: 43.94, ord: 7, sal: 113.53 },
  { h: 9, impr: 6277, clk: 51, spd: 52.33, ord: 4, sal: 70.36 },
  { h: 10, impr: 7111, clk: 30, spd: 30.5, ord: 2, sal: 35.98 },
  { h: 11, impr: 7667, clk: 42, spd: 48.37, ord: 5, sal: 83.95 },
  { h: 12, impr: 8121, clk: 62, spd: 64.83, ord: 11, sal: 182.89 },
  { h: 13, impr: 8787, clk: 57, spd: 58.52, ord: 4, sal: 71.96 },
  { h: 14, impr: 10072, clk: 81, spd: 90.9, ord: 6, sal: 111.94 },
  { h: 15, impr: 11052, clk: 87, spd: 102.49, ord: 14, sal: 231.86 },
  { h: 16, impr: 12233, clk: 76, spd: 90.28, ord: 7, sal: 123.93 },
  { h: 17, impr: 13424, clk: 106, spd: 116.54, ord: 10, sal: 167.9 },
  { h: 18, impr: 11053, clk: 74, spd: 77.21, ord: 5, sal: 82.35 },
  { h: 19, impr: 11997, clk: 84, spd: 86.38, ord: 7, sal: 119.93 },
  { h: 20, impr: 10049, clk: 83, spd: 78.37, ord: 5, sal: 82.35 },
  { h: 21, impr: 7261, clk: 57, spd: 55.95, ord: 5, sal: 79.95 },
  { h: 22, impr: 678, clk: 3, spd: 3.15, ord: 2, sal: 39.98 },
  { h: 23, impr: 0, clk: 0, spd: 0.0, ord: 0, sal: 0.0 },
];

export const UP_14D_HOURLY: HourlyPerfRow[] = [
  { h: 0, impr: 6796, clk: 28, spd: 27.87, ord: 2, sal: 35.98 },
  { h: 1, impr: 4503, clk: 31, spd: 32.62, ord: 2, sal: 31.98 },
  { h: 2, impr: 4610, clk: 21, spd: 20.23, ord: 0, sal: 0.0 },
  { h: 3, impr: 7126, clk: 25, spd: 25.04, ord: 2, sal: 37.98 },
  { h: 4, impr: 9841, clk: 32, spd: 34.21, ord: 4, sal: 72.36 },
  { h: 5, impr: 13589, clk: 63, spd: 62.4, ord: 8, sal: 139.92 },
  { h: 6, impr: 16759, clk: 75, spd: 74.86, ord: 7, sal: 127.93 },
  { h: 7, impr: 20884, clk: 96, spd: 96.53, ord: 13, sal: 219.47 },
  { h: 8, impr: 29210, clk: 158, spd: 185.68, ord: 17, sal: 292.23 },
  { h: 9, impr: 30910, clk: 169, spd: 193.98, ord: 16, sal: 275.04 },
  { h: 10, impr: 33718, clk: 184, spd: 215.0, ord: 22, sal: 396.58 },
  { h: 11, impr: 37342, clk: 213, spd: 247.35, ord: 24, sal: 421.36 },
  { h: 12, impr: 40947, clk: 220, spd: 259.65, ord: 21, sal: 364.19 },
  { h: 13, impr: 42002, clk: 232, spd: 271.17, ord: 31, sal: 532.49 },
  { h: 14, impr: 43424, clk: 258, spd: 317.1, ord: 33, sal: 560.88 },
  { h: 15, impr: 46776, clk: 243, spd: 287.79, ord: 23, sal: 390.17 },
  { h: 16, impr: 48723, clk: 253, spd: 288.27, ord: 23, sal: 399.37 },
  { h: 17, impr: 53488, clk: 287, spd: 319.57, ord: 32, sal: 556.08 },
  { h: 18, impr: 44134, clk: 209, spd: 212.68, ord: 12, sal: 201.48 },
  { h: 19, impr: 45067, clk: 231, spd: 240.33, ord: 17, sal: 305.03 },
  { h: 20, impr: 35159, clk: 164, spd: 163.09, ord: 14, sal: 249.06 },
  { h: 21, impr: 24861, clk: 104, spd: 102.85, ord: 5, sal: 84.75 },
  { h: 22, impr: 16528, clk: 91, spd: 89.59, ord: 6, sal: 101.94 },
  { h: 23, impr: 12706, clk: 66, spd: 61.79, ord: 6, sal: 106.34 },
];

export const UP_14D_WEEKDAYS: WeekdayPerfRow[] = [
  { day: '星期一', days: 2, impr: 96729, clk: 542, spd: 627.55, ord: 57, sal: 991.03 },
  { day: '星期二', days: 2, impr: 85036, clk: 448, spd: 502.29, ord: 45, sal: 809.15 },
  { day: '星期三', days: 2, impr: 90784, clk: 470, spd: 529.9, ord: 48, sal: 841.52 },
  { day: '星期四', days: 2, impr: 99944, clk: 526, spd: 564.18, ord: 49, sal: 834.31 },
  { day: '星期五', days: 2, impr: 106283, clk: 575, spd: 664.29, ord: 57, sal: 977.84 },
  { day: '星期六', days: 2, impr: 98334, clk: 515, spd: 542.34, ord: 50, sal: 854.7 },
  { day: '星期日', days: 2, impr: 91993, clk: 377, spd: 399.1, ord: 34, sal: 594.06 },
];

export const UP_1205_1217_HOURLY: HourlyPerfRow[] = [
  { h: 0, impr: 1601, clk: 9, spd: 6.06, ord: 2, sal: 37.98 },
  { h: 1, impr: 1253, clk: 4, spd: 3.34, ord: 1, sal: 19.99 },
  { h: 2, impr: 1095, clk: 3, spd: 2.87, ord: 0, sal: 0.00 },
  { h: 3, impr: 3526, clk: 19, spd: 16.42, ord: 3, sal: 53.97 },
  { h: 4, impr: 7651, clk: 55, spd: 54.96, ord: 4, sal: 75.96 },
  { h: 5, impr: 12229, clk: 74, spd: 79.93, ord: 8, sal: 153.92 },
  { h: 6, impr: 14968, clk: 95, spd: 106.69, ord: 9, sal: 169.91 },
  { h: 7, impr: 17712, clk: 120, spd: 139.33, ord: 10, sal: 184.90 },
  { h: 8, impr: 19463, clk: 127, spd: 144.92, ord: 19, sal: 362.81 },
  { h: 9, impr: 21204, clk: 158, spd: 174.58, ord: 32, sal: 632.67 },
  { h: 10, impr: 22363, clk: 130, spd: 152.98, ord: 18, sal: 338.82 },
  { h: 11, impr: 24234, clk: 152, spd: 165.15, ord: 19, sal: 359.81 },
  { h: 12, impr: 27239, clk: 185, spd: 211.54, ord: 25, sal: 477.75 },
  { h: 13, impr: 27084, clk: 159, spd: 181.64, ord: 19, sal: 367.81 },
  { h: 14, impr: 28649, clk: 192, spd: 217.18, ord: 23, sal: 428.77 },
  { h: 15, impr: 20637, clk: 123, spd: 115.36, ord: 9, sal: 167.91 },
  { h: 16, impr: 23368, clk: 140, spd: 136.04, ord: 20, sal: 379.80 },
  { h: 17, impr: 30021, clk: 208, spd: 218.03, ord: 23, sal: 428.77 },
  { h: 18, impr: 18543, clk: 89, spd: 77.24, ord: 6, sal: 112.94 },
  { h: 19, impr: 18214, clk: 103, spd: 89.67, ord: 13, sal: 242.87 },
  { h: 20, impr: 15954, clk: 106, spd: 96.37, ord: 12, sal: 231.88 },
  { h: 21, impr: 6979, clk: 31, spd: 24.57, ord: 4, sal: 77.96 },
  { h: 22, impr: 5509, clk: 43, spd: 34.94, ord: 2, sal: 37.98 },
  { h: 23, impr: 3205, clk: 15, spd: 10.90, ord: 1, sal: 19.99 },
];

export const UP_1205_1217_WEEKDAYS: WeekdayPerfRow[] = [
  { day: '星期一', days: 2, impr: 61479, clk: 356, spd: 379.02, ord: 45, sal: 852.55 },
  { day: '星期二', days: 2, impr: 76470, clk: 431, spd: 475.36, ord: 51, sal: 970.49 },
  { day: '星期三', days: 2, impr: 53880, clk: 339, spd: 351.50, ord: 43, sal: 823.56 },
  { day: '星期四', days: 2, impr: 48533, clk: 385, spd: 424.23, ord: 43, sal: 812.57 },
  { day: '星期五', days: 1, impr: 24767, clk: 143, spd: 149.42, ord: 17, sal: 319.83 },
  { day: '星期六', days: 2, impr: 54886, clk: 373, spd: 383.66, ord: 42, sal: 802.58 },
  { day: '星期日', days: 2, impr: 52686, clk: 313, spd: 297.52, ord: 41, sal: 783.59 },
];

export const UP_1207_1220_HOURLY: HourlyPerfRow[] = [
  { h: 0, impr: 1750, clk: 18, spd: 13.15, ord: 2, sal: 37.98 },
  { h: 1, impr: 1281, clk: 4, spd: 3.24, ord: 1, sal: 19.99 },
  { h: 2, impr: 1083, clk: 4, spd: 3.62, ord: 0, sal: 0.00 },
  { h: 3, impr: 3076, clk: 22, spd: 18.75, ord: 3, sal: 53.97 },
  { h: 4, impr: 7059, clk: 51, spd: 52.33, ord: 3, sal: 55.97 },
  { h: 5, impr: 13441, clk: 110, spd: 126.79, ord: 12, sal: 233.29 },
  { h: 6, impr: 16487, clk: 126, spd: 147.67, ord: 14, sal: 270.24 },
  { h: 7, impr: 19326, clk: 142, spd: 167.52, ord: 18, sal: 335.04 },
  { h: 8, impr: 21400, clk: 173, spd: 201.89, ord: 27, sal: 518.86 },
  { h: 9, impr: 23282, clk: 197, spd: 226.87, ord: 32, sal: 632.97 },
  { h: 10, impr: 24458, clk: 176, spd: 212.11, ord: 33, sal: 625.72 },
  { h: 11, impr: 26627, clk: 184, spd: 208.40, ord: 28, sal: 535.59 },
  { h: 12, impr: 30163, clk: 243, spd: 285.54, ord: 29, sal: 556.80 },
  { h: 13, impr: 30518, clk: 209, spd: 241.92, ord: 29, sal: 558.84 },
  { h: 14, impr: 32814, clk: 260, spd: 300.68, ord: 35, sal: 661.50 },
  { h: 15, impr: 22291, clk: 148, spd: 147.77, ord: 16, sal: 298.49 },
  { h: 16, impr: 25456, clk: 181, spd: 182.05, ord: 21, sal: 400.51 },
  { h: 17, impr: 35150, clk: 258, spd: 277.64, ord: 37, sal: 694.10 },
  { h: 18, impr: 19438, clk: 115, spd: 103.47, ord: 8, sal: 151.07 },
  { h: 19, impr: 19138, clk: 130, spd: 117.33, ord: 15, sal: 282.77 },
  { h: 20, impr: 17000, clk: 126, spd: 121.50, ord: 14, sal: 263.66 },
  { h: 21, impr: 6820, clk: 38, spd: 32.13, ord: 7, sal: 135.91 },
  { h: 22, impr: 5121, clk: 55, spd: 45.66, ord: 2, sal: 37.90 },
  { h: 23, impr: 3255, clk: 19, spd: 15.80, ord: 0, sal: 0.00 },
];

export const UP_1207_1220_WEEKDAYS: WeekdayPerfRow[] = [
  { day: '星期一', days: 2, impr: 61479, clk: 356, spd: 379.02, ord: 47, sal: 890.70 },
  { day: '星期二', days: 2, impr: 76470, clk: 431, spd: 475.36, ord: 53, sal: 1012.52 },
  { day: '星期三', days: 2, impr: 53880, clk: 341, spd: 354.23, ord: 44, sal: 843.07 },
  { day: '星期四', days: 2, impr: 48533, clk: 389, spd: 428.25, ord: 47, sal: 886.48 },
  { day: '星期五', days: 2, impr: 49900, clk: 399, spd: 441.05, ord: 58, sal: 1107.04 },
  { day: '星期六', days: 2, impr: 86200, clk: 639, spd: 717.38, ord: 78, sal: 1499.32 },
  { day: '星期日', days: 2, impr: 65100, clk: 434, spd: 458.54, ord: 59, sal: 1118.84 },
];
