import React from 'react';
import { tintInk } from './wardrobe';

// The hairstyles the rig's own head does not have. Each is two layers, `behind` the head and `over` it, drawn for the
// front, for a profile facing screen-right (the caller mirrors for the left) and for the back. Three-quarter uses the front.

const Y = -176;
type View = 'front' | 'profile' | 'back';
type Part = 'behind' | 'over';

const CAP_FRONT = `M -60 ${Y - 16} Q -62 ${Y - 70} 0 ${Y - 70} Q 62 ${Y - 70} 60 ${Y - 16} Q 36 ${Y - 46} 4 ${Y - 44} Q -30 ${Y - 46} -60 ${Y - 16} Z`;
const CAP_SIDE = `M -60 ${Y + 2} Q -64 ${Y - 70} 6 ${Y - 68} Q 56 ${Y - 62} 58 ${Y - 26} Q 30 ${Y - 46} 2 ${Y - 40} Q -34 ${Y - 38} -60 ${Y + 2} Z`;
const BOWL = `M -60 ${Y + 16} A 62 62 0 1 1 60 ${Y + 16} Q 40 ${Y + 46} 0 ${Y + 48} Q -40 ${Y + 46} -60 ${Y + 16} Z`;

const range = (a: number, b: number, step: number) => {
  const out: number[] = [];
  for (let v = a; step > 0 ? v <= b : v >= b; v += step) out.push(v);
  return out;
};

type CutShape = { over: string; shade?: string; behind?: string };
const cutShape = (over: string, shade?: string, behind?: string): CutShape => ({ over, shade, behind });
const BUN_MASS_V2 = 'M-30 22Q-44 2-32-19Q-14-36 14-30Q40-24 38-2Q36 18 18 24Q-2 29-30 22Z';
const BUN_SHADE_V2 = 'M-20-12Q-4-27 18-20Q2-16-20-12Z';

// Upgraded multi-angle hairstyles (3/4 left & right, asymmetric sidepart profiles, continuous wavy long curtain, continuous 3D high-bun).
// Coordinates are relative to the skull centre (0, -176).
const V2_CUTS: Record<string, Record<string, CutShape>> = {
  bob: {
    front: cutShape(
      'M-66 44C-81 10-74-52-48-67C-24-83 26-82 51-63C76-43 77 10 66 44Q56 54 44 46Q52 14 46-32Q21-35 7-57Q-11-34-49-24Q-56 10-46 46Q-56 54-66 44Z',
      'M-60-27Q-23-45-10-56Q-47-61-60-27ZM53-32Q70-8 60 36L48 43Q60 7 53-32Z',
      'M-70 46C-83-13-74-69 0-74C74-69 83-13 70 46Q36 62 0 58Q-36 62-70 46Z',
    ),
    right: cutShape(
      'M-68 44Q-85-2-64-49Q-46-79 1-77Q71-79 62-24Q52-18 39-29Q18-35 6-54Q-8-33-38-23Q-48-6-43 36Q-51 52-68 44Z',
      'M-67 28Q-68-28-32-54Q-66-53-70-8L-67 28Z',
      'M-72 46Q-91-38-49-65Q-6-90 49-59Q70-33 62 44Q18 62-72 46Z',
    ),
    left: cutShape(
      'M-62 39Q-74 12-67-30Q-52-75-4-77Q40-79 62-51Q82-17 72 44Q60 54 47 45Q58 10 47-24Q16-28 2-54Q-18-31-43-28Q-50 10-49 42Z',
      'M52-40Q76-16 65 34L54 42Q63 2 52-40Z',
      'M-68 45Q-82-55-40-69Q15-89 56-65Q85-36 74 46Q16 63-68 45Z',
    ),
    profile: cutShape(
      'M-73 43C-85 4-79-52-44-69C-16-84 38-75 56-50Q64-33 52-22Q23-28 7-47Q-4-24-26-14Q-39 7-39 45Q-58 54-73 43Z',
      'M-68 27Q-74-29-39-53Q-67-46-72-12Z',
      'M-76 50Q-91-43-46-69Q-10-85 48-60Q44-10 11 42Q-22 64-76 50Z',
    ),
    back: cutShape(
      'M-72 50C-87 1-79-55-45-69C-18-82 27-81 52-63C83-40 82 9 72 50Q39 64 0 56Q-39 64-72 50Z',
      'M-59 35Q-73-15-46-53Q-65-39-68-9Q-68 17-59 35ZM45-47Q65-20 58 42L40 48Q52 6 45-47Z',
    ),
  },
  sidepart: {
    front: cutShape(
      'M-62-13Q-73-55-41-70Q-20-81 8-73Q28-85 53-66Q72-52 62-14L55 0L48-31Q16-34 6-57Q-17-35-50-31L-57 2Z',
      'M-56-37Q-35-60-2-65Q-28-67-46-53ZM16-66Q48-75 59-48Q43-62 16-66Z',
    ),
    right: cutShape(
      'M-64-7Q-76-49-42-70Q-21-80 11-74Q38-81 56-60Q67-47 61-24Q34-29 13-57Q-8-36-45-30L-56 0Z',
      'M-60-32Q-42-59-1-65Q-40-69-60-32Z',
    ),
    left: cutShape(
      'M-60-17Q-63-54-36-71Q-12-84 9-73Q35-80 58-63Q75-44 63-9L53 4L49-29Q15-37 4-56Q-22-35-53-33Z',
      'M20-68Q52-71 62-42Q44-56 20-68Z',
    ),
    profileRight: cutShape(
      'M-64 10Q-73-15-61-48Q-46-73-14-74Q12-76 32-71Q51-67 60-48Q63-37 52-29Q26-44 2-42Q-25-42-38-12L-46 18Z',
      'M-56-28Q-36-64 30-62Q-17-69-44-46Z',
    ),
    profileLeft: cutShape(
      'M-64 10Q-73-15-61-48Q-46-73-14-74Q6-76 18-68Q38-75 54-58Q63-44 55-28Q34-36 18-52Q0-36-36-18L-46 18Z',
      'M-54-26Q-32-62 20-60Q-18-68-44-44Z',
    ),
    profile: cutShape(
      'M-64 10Q-73-15-61-48Q-46-73-14-74Q12-76 32-71Q51-67 60-48Q63-37 52-29Q26-44 2-42Q-25-42-38-12L-46 18Z',
      'M-56-28Q-36-64 30-62Q-17-69-44-46Z',
    ),
    back: cutShape(
      'M-64 14Q-74-27-55-55Q-33-79 0-76Q38-81 58-55Q77-26 64 14Q45 40 19 41L9 48H-14L-21 41Q-48 42-64 14Z',
      'M-49 6Q-60-32-34-54Q-53-29-43 11Z',
    ),
  },
  afro: {
    front: cutShape(
      'M-66 2C-82 3-92-12-83-29Q-98-48-75-60Q-76-82-52-82Q-45-102-23-94Q-9-111 9-98Q30-111 44-89Q68-94 76-71Q96-62 88-43Q103-22 80-12Q79 7 65 4Q67-20 52-25Q37-21 29-40Q12-27 1-39Q-16-24-29-32Q-40-18-57-23Z',
      'M-72-44Q-70-66-50-68Q-39-85-20-79Q-47-70-50-57Q-65-59-72-44Z',
    ),
    right: cutShape(
      'M-69 10Q-88 8-84-14Q-99-31-85-46Q-90-66-68-74Q-65-95-43-91Q-25-110-8-97Q15-110 33-94Q56-98 66-80Q88-76 88-55Q104-32 83-20Q66-12 53-27Q32-20 21-40Q1-26-17-34Q-29-15-51-22L-59 8Z',
      'M-71-45Q-65-69-44-71Q-31-89-12-81Q-38-75-43-61Q-61-62-71-45Z',
    ),
    left: cutShape(
      'M-66 4Q-85-6-81-22Q-95-33-84-50Q-88-68-66-76Q-59-98-36-91Q-26-110-5-98Q15-110 32-96Q53-102 65-81Q88-83 89-62Q106-42 90-26Q94 1 69 9L56-23Q38-12 24-34Q5-19-10-38Q-29-22-44-34Q-62-26-66 4Z',
      'M36-78Q64-86 77-59Q62-73 36-78Z',
    ),
    profile: cutShape(
      'M-72 21Q-91 17-88-5Q-103-19-90-36Q-99-58-78-68Q-79-91-57-90Q-42-108-23-98Q-7-113 12-99Q32-111 49-89Q76-92 80-70Q105-56 91-36Q86-19 65-20Q49-39 26-33Q12-22-3-34Q-24-17-43-25L-51 11Z',
      'M-76-30Q-72-69-46-73Q-34-90-15-84Q-47-74-52-57Q-67-53-76-30Z',
    ),
    back: cutShape(
      'M-70 27Q-91 20-86 1Q-102-18-88-34Q-98-55-77-66Q-81-88-56-88Q-45-107-24-99Q-8-113 11-98Q34-109 47-91Q70-98 80-75Q103-62 92-40Q107-19 91-3Q94 19 71 28Q64 45 40 43Q24 60 6 50Q-15 62-33 49Q-56 54-70 27Z',
      'M-73-20Q-71-59-44-63Q-33-80-16-78Q-44-68-48-53Q-65-49-73-20ZM42-61Q74-55 74-16Q68-43 42-61Z',
    ),
  },
  long: {
    front: cutShape(
      'M-64 20Q-78-56-30-77Q0-86 30-75Q76-62 65 20Q58 34 50 22Q54-6 47-30Q24-37 9-58Q-4-36-48-24Q-54 4-49 24Q-57 34-64 20Z',
      'M-60-28Q-44-64-10-69Q-39-51-55-28ZM48-34Q64-14 58 18Q56-10 44-34Z',
      'M-80 118Q-94 94-82 64Q-74 44-82 16Q-89-18-71-54Q-46-86 2-82Q60-86 78-46Q90-14 78 20Q70 46 84 74Q94 98 78 120Q56 130 32 118Q2 132-28 118Q-56 132-80 118Z',
    ),
    left: cutShape(
      'M-61 8Q-79-58-24-78Q6-87 32-73Q73-70 76-20Q78 10 62 36Q51 24 53-25Q23-33 8-57Q-15-35-48-25Q-54-2-61 8Z',
      'M56-48Q73-24 67 6Q61-24 47-49Z',
      'M-76 112Q-88 88-74 56Q-66 36-78 8Q-88-34-58-66Q-34-87 14-83Q76-88 89-28Q98 6 82 40Q74 60 90 96Q94 122 70 130Q44 134 20 120Q-8 132-34 118Q-58 128-76 112Z',
    ),
    right: cutShape(
      'M-66 26Q-86-42-46-72Q-24-84 8-79Q46-84 64-54Q74-34 58-21Q33-29 15-56Q-2-40-39-26Q-50-8-48 26Q-56 36-66 26Z',
      'M-70-12Q-76-48-45-64Q-63-41-61-18Z',
      'M-86 122Q-96 92-80 62Q-72 44-84 18Q-95-12-76-48Q-49-88 8-83Q56-88 73-54Q86-30 74 10Q64 38 78 72Q86 100 66 116Q40 128 14 116Q-16 132-44 118Q-68 134-86 122Z',
    ),
    profile: cutShape(
      'M-72 20Q-88-48-46-73Q-16-87 24-74Q56-76 64-48Q66-33 54-22Q25-32 10-54Q-6-30-28-20Q-42-10-42 26Q-56 36-72 20Z',
      'M-70-26Q-65-62-36-65Q-58-52-60-29Z',
      'M-90 118Q-104 88-88 58Q-78 40-88 14Q-96-22-72-58Q-44-89-4-79Q54-74 62-45L-14-8Q-32 24-18 54Q-6 84-18 118Q-42 134-58 112Q-78 136-90 118Z',
    ),
    back: cutShape(
      'M-83 124Q-98 96-83 64Q-75 42-85 20Q-96-20-73-55Q-52-85-2-85Q57-85 77-51Q96-18 84 17Q72 38 88 70Q97 97 81 125Q53 138 31 117Q7 144-15 119Q-43 136-59 118Z',
      'M-58-54Q-82-19-65 24Q-53 54-68 88Q-54 63-52 47Q-61 12-58-12ZM38-57Q78-25 61 17Q57 43 71 74Q54 62 49 43Q47 24 56-1Q61-31 38-57Z',
    ),
  },
  'high-bun': {
    front: cutShape(
      'M-62-4Q-76-48-42-68Q-20-78 2-74Q34-82 56-60Q71-44 61-8L55 3L48-24Q26-31 16-52Q-6-29-47-24L-54 6Z',
      'M-56-39Q-38-61-4-64Q-31-69-48-52Z',
      BUN_MASS_V2,
    ),
    left: cutShape(
      'M-60-6Q-73-50-36-71Q-8-81 22-72Q60-76 68-40Q72-12 61 10L53 2L48-26Q14-30-2-52Q-18-34-48-26Z',
      'M52-49Q62-34 62-20L54-30Z',
      BUN_MASS_V2,
    ),
    right: cutShape(
      'M-63 12Q-79-12-64-48Q-50-74-8-76Q40-79 60-52Q68-38 52-24Q25-31 12-53Q-10-32-34-24Q-48-8-50 16Z',
      'M-60-32Q-44-62-16-62Q-48-61-60-32Z',
      BUN_MASS_V2,
    ),
    profile: cutShape(
      'M-63 14Q-80-10-64-48Q-50-74-8-76Q40-79 60-52Q68-38 52-24Q25-31 12-53Q-10-32-32-24Q-48-8-50 18Z',
      'M-62-28Q-50-63-5-67Q-41-54-53-31Z',
      BUN_MASS_V2,
    ),
    back: cutShape(
      'M-64 11Q-76-24-55-57Q-34-83-2-75Q37-84 60-52Q78-22 64 11Q42 47 0 49Q-44 46-64 11Z',
      'M-49 18Q-62-17-38-50Q-54-12-40 26Z',
      BUN_MASS_V2,
    ),
  },
  ponytail: {
    front: cutShape(
      'M-62 12Q-73-20-58-52Q-40-77-4-75Q36-78 58-52Q73-20 62 12Q56 22 50 10Q50-16 42-30Q18-34 6-54Q-8-34-42-26Q-50-12-50 10Q-56 22-62 12Z',
      'M-55-34Q-32-66 4-67Q-30-56-48-32Z',
    ),
    left: cutShape(
      'M-59 6Q-72-24-56-54Q-38-78 4-76Q44-76 62-48Q74-20 64 14Q56 24 50 10Q52-14 44-28Q18-33 4-53Q-16-32-44-28Q-54-12-59 6Z',
      'M24-66Q54-60 62-24Q46-48 24-66Z',
    ),
    right: cutShape(
      'M-64 14Q-74-20-62-48Q-44-76-4-76Q38-78 56-54Q72-24 59 6Q54-12 44-28Q16-32-4-53Q-18-33-44-28Q-52-14-50 10Q-56 24-64 14Z',
      'M-62-24Q-54-60-24-66Q-46-48-62-24Z',
    ),
    profile: cutShape(
      'M-63 14Q-80-10-64-48Q-50-74-8-76Q40-79 60-52Q68-38 52-24Q25-31 12-53Q-10-32-32-24Q-48-8-50 18Z',
      'M-62-28Q-50-63-5-67Q-41-54-53-31Z',
    ),
    back: cutShape(
      'M-64 14Q-76-24-55-57Q-34-81-2-75Q37-82 60-52Q78-22 64 14Q42 48 0 50Q-44 47-64 14Z',
      'M-49 18Q-62-17-38-50Q-54-12-40 26Z',
    ),
  },
  bun: {
    front: cutShape(
      'M-62-2Q-75-46-42-68Q-18-78 4-74Q34-80 56-58Q71-42 61-6L54 6L48-24Q24-32 10-50Q-12-30-46-24L-54 8Z',
      'M-54-36Q-34-62 0-65Q-30-56-48-34Z',
    ),
    left: cutShape(
      'M-59-4Q-72-48-36-71Q-8-80 22-72Q58-76 66-42Q72-14 61 12L53 4L48-26Q14-30-2-50Q-18-34-48-26Z',
      'M42-56Q62-36 62-14L52-28Z',
    ),
    right: cutShape(
      'M-63 14Q-78-12-64-48Q-48-74-8-76Q40-78 60-50Q67-36 52-24Q24-30 10-52Q-12-32-34-24Q-48-8-50 18Z',
      'M-60-30Q-44-62-14-64Q-46-54-58-28Z',
    ),
    profile: cutShape(
      'M-63 14Q-80-10-64-48Q-50-74-8-76Q40-79 60-52Q68-38 52-24Q25-31 12-53Q-10-32-32-24Q-48-8-50 18Z',
      'M-62-28Q-50-63-5-67Q-41-54-53-31Z',
    ),
    back: cutShape(
      'M-64 12Q-76-24-55-57Q-34-81-2-75Q37-82 60-52Q78-22 64 12Q42 47 0 49Q-44 46-64 12Z',
      'M-49 18Q-62-17-38-50Q-54-12-40 26Z',
    ),
  },
  buzz: {
    front: cutShape(
      'M-59-8Q-64-46-36-62Q0-70 36-62Q64-46 59-8L54 4L50-24Q28-36 0-36Q-28-36-50-24L-54 4Z',
      'M-46-42Q-20-60 12-58Q-18-52-40-36Z',
    ),
    left: cutShape(
      'M-57-12Q-60-48-32-63Q4-70 40-60Q64-44 61-6L54 6L50-24Q22-37-4-35Q-32-34-52-20Z',
      'M12-58Q44-56 56-30Q38-46 12-58Z',
    ),
    right: cutShape(
      'M-61-6Q-64-44-40-60Q-4-70 32-63Q60-48 57-12L52-20Q32-34 4-35Q-22-37-50-24L-54 6Z',
      'M-56-30Q-44-56-12-58Q-38-46-56-30Z',
    ),
    profile: cutShape(
      'M-60 12Q-66-20-56-48Q-40-68-4-68Q38-68 54-46Q58-36 52-28Q24-40-6-32Q-26-26-34-4L-42 16Z',
      'M-50-30Q-34-58 18-58Q-16-62-42-40Z',
    ),
    back: cutShape(
      'M-61 12Q-68-26-48-54Q-26-70 0-70Q26-70 48-54Q68-26 61 12Q42 36 18 38L10 44H-10L-18 38Q-42 36-61 12Z',
      'M-46 2Q-54-32-28-54Q-48-28-38 8Z',
    ),
  },
  curls: {
    front: cutShape(
      'M-62-2Q-76-6-72-24Q-84-42-66-54Q-64-76-40-76Q-28-92-8-84Q10-96 28-82Q50-86 60-66Q80-56 72-36Q84-18 68-8Q66 6 55 2Q54-18 42-26Q26-22 16-38Q0-26-14-36Q-28-22-44-28Q-54-14-62-2Z',
      'M-58-42Q-52-64-32-64Q-22-78-4-72Q-34-66-42-52Q-52-52-58-42Z',
    ),
    left: cutShape(
      'M-58-4Q-72-12-66-28Q-78-44-62-56Q-58-76-34-76Q-20-92 2-84Q22-94 40-80Q62-82 70-60Q86-48 76-28Q84-8 66 6L54-20Q36-16 22-34Q4-22-14-36Q-32-22-46-28Q-54-16-58-4Z',
      'M24-72Q54-74 66-46Q50-60 24-72Z',
    ),
    right: cutShape(
      'M-66 6Q-84-8-76-28Q-86-48-70-60Q-62-82-40-80Q-22-94-2-84Q20-92 34-76Q58-76 62-56Q78-44 66-28Q72-12 58-4Q54-16 46-28Q32-22 14-36Q-4-22-22-34Q-36-16-54-20Z',
      'M-66-46Q-54-74-24-72Q-50-60-66-46Z',
    ),
    profile: cutShape(
      'M-65 14Q-80 8-76-12Q-88-28-74-44Q-80-66-58-72Q-52-90-28-84Q-12-96 8-84Q30-92 46-74Q68-74 70-52Q82-36 66-24Q46-34 26-30Q10-20-8-32Q-26-18-42-20L-48 12Z',
      'M-64-28Q-58-64-32-68Q-18-80 2-74Q-34-68-42-50Q-56-48-64-28Z',
    ),
    back: cutShape(
      'M-64 20Q-82 12-76-8Q-88-26-74-42Q-82-64-60-72Q-56-90-32-84Q-14-96 4-86Q24-96 42-82Q64-86 72-64Q88-50 78-30Q88-10 74 8Q72 28 52 34Q34 48 14 44Q-6 52-24 44Q-48 48-64 20Z',
      'M-62-18Q-58-54-32-60Q-48-34-44-6ZM34-56Q64-48 64-14Q56-38 34-56Z',
    ),
  },
  braids: {
    front: cutShape(
      'M-62 10Q-74-24-56-56Q-36-78 0-76Q36-78 56-56Q74-24 62 10Q54 18 50 4Q48-22 36-34Q14-42 0-56Q-14-42-36-34Q-48-22-50 4Q-54 18-62 10Z',
      'M-50-36Q-30-66-4-66Q-28-54-44-34ZM4-66Q30-66 50-36Q34-54 4-66Z',
    ),
    left: cutShape(
      'M-59 6Q-72-26-54-56Q-34-78 4-76Q42-78 60-52Q74-22 64 12Q54 20 50 4Q48-22 36-34Q14-42 2-56Q-16-40-40-32Q-50-16-59 6Z',
      'M20-66Q50-60 60-28Q44-48 20-66Z',
    ),
    right: cutShape(
      'M-64 12Q-74-22-60-52Q-42-78-4-76Q34-78 54-56Q72-26 59 6Q50-16 40-32Q16-40-2-56Q-14-42-36-34Q-48-22-50 4Q-54 20-64 12Z',
      'M-60-28Q-50-60-20-66Q-44-48-60-28Z',
    ),
    profile: cutShape(
      'M-63 14Q-78-14-62-50Q-46-75-6-76Q38-78 58-52Q66-38 52-24Q24-32 10-52Q-12-32-34-24Q-48-8-50 18Z',
      'M-60-28Q-48-62-4-66Q-40-52-52-28Z',
    ),
    back: cutShape(
      'M-64 14Q-76-24-55-57Q-34-80 0-76Q34-80 55-57Q76-24 64 14Q42 46 0 48Q-42 46-64 14Z',
      'M-48 14Q-60-18-36-52Q-52-14-38 22Z',
    ),
  },
  bunches: {
    front: cutShape(
      'M-62 10Q-74-24-56-56Q-36-78 0-76Q36-78 56-56Q74-24 62 10Q54 18 50 4Q48-22 36-34Q14-42 0-56Q-14-42-36-34Q-48-22-50 4Q-54 18-62 10Z',
      'M-50-36Q-30-66-4-66Q-28-54-44-34ZM4-66Q30-66 50-36Q34-54 4-66Z',
    ),
    left: cutShape(
      'M-59 6Q-72-26-54-56Q-34-78 4-76Q42-78 60-52Q74-22 64 12Q54 20 50 4Q48-22 36-34Q14-42 2-56Q-16-40-40-32Q-50-16-59 6Z',
      'M20-66Q50-60 60-28Q44-48 20-66Z',
    ),
    right: cutShape(
      'M-64 12Q-74-22-60-52Q-42-78-4-76Q34-78 54-56Q72-26 59 6Q50-16 40-32Q16-40-2-56Q-14-42-36-34Q-48-22-50 4Q-54 20-64 12Z',
      'M-60-28Q-50-60-20-66Q-44-48-60-28Z',
    ),
    profile: cutShape(
      'M-63 14Q-78-14-62-50Q-46-75-6-76Q38-78 58-52Q66-38 52-24Q24-32 10-52Q-12-32-34-24Q-48-8-50 18Z',
      'M-60-28Q-48-62-4-66Q-40-52-52-28Z',
    ),
    back: cutShape(
      'M-64 14Q-76-24-55-57Q-34-80 0-76Q34-80 55-57Q76-24 64 14Q42 46 0 48Q-42 46-64 14Z',
      'M-48 14Q-60-18-36-52Q-52-14-38 22Z',
    ),
  },
  suit: {
    front: cutShape(
      'M-62-10Q-72-54-38-72Q-10-82 16-74Q44-80 60-56Q72-40 62-10L54 4L48-30Q22-38 10-56Q-14-38-48-30L-54 4Z',
      'M-50-44Q-24-68 10-66Q-22-58-44-40Z',
    ),
    left: cutShape(
      'M-59-14Q-64-54-34-72Q-4-82 22-74Q50-78 64-54Q74-36 63-8L53 6L48-30Q18-40 6-56Q-20-38-52-32Z',
      'M20-68Q52-68 62-38Q44-54 20-68Z',
    ),
    right: cutShape(
      'M-63-8Q-74-36-64-54Q-50-78-22-74Q4-82 34-72Q64-54 59-14L52-32Q20-38-6-56Q-18-40-48-30L-53 6Z',
      'M-62-38Q-52-68-20-68Q-44-54-62-38Z',
    ),
    profile: cutShape(
      'M-63 12Q-74-16-62-50Q-46-75-12-76Q22-80 48-68Q64-58 62-34Q58-24 46-28Q22-44-4-40Q-28-38-38-10L-45 18Z',
      'M-54-32Q-34-66 32-64Q-16-70-44-46Z',
    ),
    back: cutShape(
      'M-64 14Q-74-26-54-56Q-32-78 0-76Q32-78 54-56Q74-26 64 14Q44 38 18 40L8 46H-8L-18 40Q-44 38-64 14Z',
      'M-48 4Q-58-32-32-54Q-52-28-42 10Z',
    ),
  },
  wavy: {
    front: cutShape(
      'M-64 2Q-78-28-64-58Q-44-82-12-76Q8-88 32-78Q66-72 72-38Q78-14 64 4Q56 12 48-4Q48-24 34-34Q12-34 0-52Q-16-34-42-30Q-50-16-48-2Q-56 12-64 2Z',
      'M-58-38Q-40-68-8-68Q-34-58-50-36ZM18-68Q50-66 64-36Q46-54 18-68Z',
      'M-70 18Q-82-14-68-48Q-46-80 0-78Q46-80 68-48Q82-14 70 18Q52 28 46 6L-46 6Q-52 28-70 18Z',
    ),
    left: cutShape(
      'M-61-2Q-74-30-58-60Q-36-82-4-78Q24-88 50-72Q76-54 74-18Q74 4 60 12Q50 4 50-24Q22-34 6-52Q-16-34-46-30Q-54-16-61-2Z',
      'M24-70Q58-64 68-30Q50-50 24-70Z',
      'M-66 16Q-78-18-62-52Q-38-82 8-78Q58-82 76-42Q86-10 74 22Q54 32 44 10L-48 8Z',
    ),
    right: cutShape(
      'M-60 12Q-74 4-74-18Q-76-54-50-72Q-24-88 4-78Q36-82 58-60Q74-30 61-2Q54-16 46-30Q16-34-6-52Q-22-34-50-24Q-50 4-60 12Z',
      'M-68-30Q-58-64-24-70Q-50-50-68-30Z',
      'M-74 22Q-86-10-76-42Q-58-82-8-78Q38-82 62-52Q78-18 66 16L48 8L-44 10Q-54 32-74 22Z',
    ),
    profile: cutShape(
      'M-66 16Q-82-12-68-50Q-48-78-10-78Q24-86 52-66Q70-50 62-26Q34-36 10-48Q-12-30-34-22Q-46-6-48 20Z',
      'M-64-26Q-52-64-6-68Q-42-54-54-28Z',
      'M-74 28Q-88-10-72-52Q-46-82-6-76L-18-10Q-34 16-48 34Q-64 40-74 28Z',
    ),
    back: cutShape(
      'M-68 24Q-84-16-62-56Q-38-84 0-80Q38-84 62-56Q84-16 68 24Q44 48 16 44Q0 54-16 44Q-44 48-68 24Z',
      'M-54 10Q-66-26-40-58Q-56-20-44 18ZM36-56Q64-26 56 16Q52-18 36-56Z',
    ),
  },
  waves: {
    front: cutShape(
      'M-64 22Q-78-46-34-76Q-2-84 28-74Q74-58 65 22Q56 34 48 20Q54-6 46-30Q22-36 8-56Q-8-34-46-26Q-54 2-48 22Q-56 34-64 22Z',
      'M-58-28Q-42-64-8-68Q-38-50-54-26ZM46-32Q64-12 58 20Q54-8 42-32Z',
      'M-78 78Q-90 54-76 26Q-86-14-68-52Q-42-84 0-80Q46-84 70-50Q86-14 76 26Q90 54 78 78Q54 90 32 76Q0 88-32 76Q-54 90-78 78Z',
    ),
    left: cutShape(
      'M-60 12Q-76-48-26-76Q4-84 32-72Q72-64 74-18Q76 12 62 32Q50 22 52-24Q22-32 6-54Q-16-34-46-26Q-54-2-60 12Z',
      'M52-46Q70-22 64 10Q58-20 44-46Z',
      'M-74 74Q-86 48-72 20Q-84-20-58-60Q-34-84 12-80Q70-84 84-28Q92 8 78 38Q88 64 68 82Q42 90 18 76Q-10 88-36 76Q-58 88-74 74Z',
    ),
    right: cutShape(
      'M-62 32Q-76 12-74-18Q-72-64-32-72Q-4-84 26-76Q76-48 60 12Q54-2 46-26Q16-34-6-54Q-22-32-52-24Q-50 22-62 32Z',
      'M-64 10Q-70-22-52-46Q-44-46-58-20Z',
      'M-68 82Q-88 64-78 38Q-92 8-84-28Q-70-84-12-80Q34-84 58-60Q84-20 72 20Q86 48 74 74Q58 88 36 76Q10 88-18 76Q-42 90-68 82Z',
    ),
    profile: cutShape(
      'M-70 22Q-86-42-46-72Q-16-84 24-74Q56-74 62-46Q64-32 52-22Q24-32 10-52Q-6-30-28-20Q-42-8-42 26Q-56 36-70 22Z',
      'M-68-24Q-62-60-34-64Q-56-50-58-26Z',
      'M-82 78Q-96 50-80 22Q-90-18-68-56Q-42-86-4-78L-14-12Q-30 20-20 50Q-14 70-26 84Q-48 92-62 76Q-74 92-82 78Z',
    ),
    back: cutShape(
      'M-80 82Q-94 56-78 26Q-90-14-70-54Q-46-84 0-82Q46-84 70-54Q90-14 78 26Q94 56 80 82Q52 94 28 80Q0 94-28 80Q-52 94-80 82Z',
      'M-56-50Q-76-14-62 24Q-52 48-64 68Q-52 46-52 24Q-58-4-56-50ZM38-52Q72-18 58 24Q52 48 64 68Q50 48 48 24Q54-18 38-52Z',
    ),
  },
};

const PONYTAIL_MASS_V2 = 'M 0 -8 C -26 -24 -44 -2 -44 36 C -44 64 -32 82 -18 92 C -10 74 -6 46 -2 14 Z';
const PONYTAIL_SHADE_V2 = 'M -12 -4 C -30 -4 -36 22 -32 54 C -26 30 -20 12 -12 -4 Z';
const PONYTAIL_BACK_V2 = 'M -12 -18 C -28 2 -32 42 -22 86 C -10 100 10 100 22 86 C 32 42 28 2 12 -18 Z';
const BUN_LOW_V2 = 'M-26 16Q-36 0-26-16Q-10-28 12-24Q34-18 32 0Q30 16 14 20Q-4 24-26 16Z';

const WovenBraid: React.FC<{ x: number; y0: number; len?: number; color: string; line: string }> = ({ x, y0, len = 84, color, line }) => {
  const segs = 5;
  const step = len / segs;
  const ptsL: string[] = [];
  const ptsR: string[] = [];
  for (let i = 0; i <= segs; i++) {
    const y = y0 + i * step;
    const w = 10.5 - i * 1.1;
    const bulge = i < segs ? 1.8 : 0;
    if (i === 0) {
      ptsL.push(`M ${(x - w).toFixed(1)} ${y.toFixed(1)}`);
      ptsR.push(`L ${(x + w).toFixed(1)} ${y.toFixed(1)}`);
    } else {
      const ym = y - step * 0.5;
      ptsL.push(`Q ${(x - w - bulge).toFixed(1)} ${ym.toFixed(1)} ${(x - w).toFixed(1)} ${y.toFixed(1)}`);
      ptsR.unshift(`Q ${(x + w + bulge).toFixed(1)} ${ym.toFixed(1)} ${(x + w).toFixed(1)} ${(y - step).toFixed(1)}`);
    }
  }
  const yTip = y0 + len;
  const outline = `${ptsL.join(' ')} Q ${x.toFixed(1)} ${(yTip + 16).toFixed(1)} ${(x + 5).toFixed(1)} ${yTip.toFixed(1)} ${ptsR.join(' ')} Z`;
  const hLine = tintInk(line, color);
  return (
    <g>
      <path d={outline} fill={color} stroke={hLine} strokeWidth={2.1} strokeLinejoin="round" />
      {[0, 1, 2, 3].map((i) => {
        const yy = y0 + (i + 0.5) * step;
        const w = 9 - i * 1.1;
        return (
          <path
            key={i}
            d={`M ${(x - w + 1).toFixed(1)} ${(yy - 3).toFixed(1)} Q ${x.toFixed(1)} ${(yy + 5).toFixed(1)} ${(x + w - 1).toFixed(1)} ${(yy - 3).toFixed(1)}`}
            stroke={hLine}
            strokeWidth={1.5}
            fill="none"
            opacity={0.55}
            strokeLinecap="round"
          />
        );
      })}
      <rect x={x - 6.5} y={yTip - 4} width={13} height={5.5} rx={2.5} fill={hLine} opacity={0.85} />
    </g>
  );
};

export const HairLayer: React.FC<{ style: string; view: View; part: Part; color: string; line: string; yaw?: number }> = ({ style, view, part, color, line, yaw = 0 }) => {
  const hLine = tintInk(line, color);
  const v2 = V2_CUTS[style];
  if (v2) {
    if (style === 'high-bun' && part === 'behind') {
      const absY = Math.abs(yaw);
      const fold = absY <= 1 ? absY : Math.max(0, 2 - absY);
      const sinFold = Math.sin(fold * (Math.PI / 2));
      const bx = view === 'back' ? 0 : view === 'profile' ? -sinFold * 32 : -Math.sign(yaw) * sinFold * 32;
      const by = view === 'back' ? -92 : -94 + fold * 3;
      const rot = -bx * 0.24;
      return (
        <g transform={`translate(${bx.toFixed(1)} ${(Y + by).toFixed(1)}) rotate(${rot.toFixed(1)})`}>
          <path d={BUN_MASS_V2} fill={color} stroke={hLine} strokeWidth={2.2} strokeLinejoin="round" />
          <path d={BUN_SHADE_V2} fill="#FFF4D8" opacity={0.24} />
        </g>
      );
    }
    if (style === 'ponytail') {
      if (part === 'behind') {
        if (view === 'back') return null;
        const absY = Math.abs(yaw);
        const fold = absY <= 1 ? absY : Math.max(0, 2 - absY);
        const sinFold = Math.sin(fold * (Math.PI / 2));
        // In profile, headT flips yaw < 0 so back of head is always -x. In front/3-4, back of head is -sign(yaw).
        const side = view === 'profile' ? -1 : absY >= 0.14 ? -Math.sign(yaw) : -1;
        const bx = side * (view === 'profile' ? 54 : 46 + sinFold * 10);
        const by = view === 'profile' ? -22 : -18 - sinFold * 4;
        const sx = view === 'profile' ? 1 : (0.72 + 0.28 * sinFold) * (side < 0 ? 1 : -1);
        return (
          <g transform={`translate(${bx.toFixed(1)} ${(Y + by).toFixed(1)}) scale(${sx.toFixed(3)} 1)`}>
            <path d={PONYTAIL_MASS_V2} fill={color} stroke={hLine} strokeWidth={2.2} strokeLinejoin="round" />
            <path d={PONYTAIL_SHADE_V2} fill="#FFF4D8" opacity={0.24} />
            <ellipse cx={-2} cy={-4} rx={7} ry={9} fill={hLine} opacity={0.85} />
          </g>
        );
      }
      // part === 'over': draw crown; on back view also draw centered flowing ponytail over back bowl
      const angle: string = view === 'front' && Math.abs(yaw) >= 0.2 ? (yaw > 0 ? 'right' : 'left') : view;
      const art = v2[angle] ?? v2.front;
      return (
        <g transform={`translate(0 ${Y})`}>
          <path d={art.over} fill={color} stroke={hLine} strokeWidth={2.2} strokeLinejoin="round" />
          {art.shade ? <path d={art.shade} fill="#FFF4D8" opacity={0.24} /> : null}
          {view === 'back' ? (
            <g transform="translate(0 -12)">
              <path d={PONYTAIL_BACK_V2} fill={color} stroke={hLine} strokeWidth={2.2} strokeLinejoin="round" />
              <path d="M -8 4 Q -14 38 -8 72 Q -2 40 -2 4 Z" fill="#FFF4D8" opacity={0.24} />
              <rect x={-13} y={-22} width={26} height={9} rx={4.5} fill={hLine} opacity={0.85} />
            </g>
          ) : null}
        </g>
      );
    }
    if (style === 'bun') {
      if (part === 'behind') {
        if (view === 'back') return null;
        const absY = Math.abs(yaw);
        const fold = absY <= 1 ? absY : Math.max(0, 2 - absY);
        const sinFold = Math.sin(fold * (Math.PI / 2));
        const bx = view === 'profile' ? -58 : -Math.sign(yaw || 1) * sinFold * 54;
        const by = view === 'profile' ? -36 : -66 + sinFold * 28;
        return (
          <g transform={`translate(${bx.toFixed(1)} ${(Y + by).toFixed(1)})`}>
            <path d={BUN_LOW_V2} fill={color} stroke={hLine} strokeWidth={2.2} strokeLinejoin="round" />
            <path d="M-16-8Q-2-20 16-14Q2-10-16-8Z" fill="#FFF4D8" opacity={0.24} />
          </g>
        );
      }
      const angle: string = view === 'front' && Math.abs(yaw) >= 0.2 ? (yaw > 0 ? 'right' : 'left') : view;
      const art = v2[angle] ?? v2.front;
      return (
        <g transform={`translate(0 ${Y})`}>
          <path d={art.over} fill={color} stroke={hLine} strokeWidth={2.2} strokeLinejoin="round" />
          {art.shade ? <path d={art.shade} fill="#FFF4D8" opacity={0.24} /> : null}
          {view === 'back' ? (
            <g transform="translate(0 -24)">
              <path d={BUN_LOW_V2} fill={color} stroke={hLine} strokeWidth={2.2} strokeLinejoin="round" />
              <path d="M-16-8Q-2-20 16-14Q2-10-16-8Z" fill="#FFF4D8" opacity={0.24} />
              <rect x={-16} y={14} width={32} height={6.5} rx={3} fill={hLine} opacity={0.8} />
            </g>
          ) : null}
        </g>
      );
    }
    if (style === 'braids') {
      if (part === 'behind') {
        if (view === 'back') return null;
        if (view === 'profile') {
          return (
            <g transform={`translate(0 ${Y})`}>
              <WovenBraid x={-52} y0={6} len={86} color={color} line={line} />
            </g>
          );
        }
        const shift = -yaw * 10;
        return (
          <g transform={`translate(0 ${Y})`}>
            <WovenBraid x={-60 + shift} y0={6} len={84} color={color} line={line} />
            <WovenBraid x={60 + shift} y0={6} len={84} color={color} line={line} />
          </g>
        );
      }
      const angle: string = view === 'front' && Math.abs(yaw) >= 0.2 ? (yaw > 0 ? 'right' : 'left') : view;
      const art = v2[angle] ?? v2.front;
      return (
        <g transform={`translate(0 ${Y})`}>
          <path d={art.over} fill={color} stroke={hLine} strokeWidth={2.2} strokeLinejoin="round" />
          {art.shade ? <path d={art.shade} fill="#FFF4D8" opacity={0.24} /> : null}
          {view === 'back' ? (
            <>
              <WovenBraid x={-26} y0={28} len={78} color={color} line={line} />
              <WovenBraid x={26} y0={28} len={78} color={color} line={line} />
            </>
          ) : null}
        </g>
      );
    }
    if (style === 'bunches') {
      const puff = (cx: number, cy: number, k = 1) => (
        <g key={`${cx}-${cy}`} transform={`translate(${cx.toFixed(1)} ${cy.toFixed(1)}) scale(${k.toFixed(2)})`}>
          <path d="M-20 14Q-30 0-22-16Q-8-28 10-22Q28-18 26 2Q24 18 8 22Q-8 24-20 14Z" fill={color} stroke={hLine} strokeWidth={2.2} strokeLinejoin="round" />
          <path d="M-12-8Q0-18 14-12Q2-8-12-8Z" fill="#FFF4D8" opacity={0.24} />
        </g>
      );
      if (part === 'behind') {
        if (view === 'back') return null;
        if (view === 'profile') return <g transform={`translate(0 ${Y})`}>{puff(-58, -26, 0.96)}</g>;
        const sh = -yaw * 12;
        return <g transform={`translate(0 ${Y})`}>{puff(-68 + sh, -24, 0.95)}{puff(68 + sh, -24, 0.95)}</g>;
      }
      const angle: string = view === 'front' && Math.abs(yaw) >= 0.2 ? (yaw > 0 ? 'right' : 'left') : view;
      const art = v2[angle] ?? v2.front;
      return (
        <g transform={`translate(0 ${Y})`}>
          <path d={art.over} fill={color} stroke={hLine} strokeWidth={2.2} strokeLinejoin="round" />
          {art.shade ? <path d={art.shade} fill="#FFF4D8" opacity={0.24} /> : null}
          {view === 'back' ? <>{puff(-58, -24, 0.95)}{puff(58, -24, 0.95)}</> : null}
        </g>
      );
    }
    let angle: string = view === 'front' && Math.abs(yaw) >= 0.2 ? (yaw > 0 ? 'right' : 'left') : view;
    if (view === 'profile' && v2.profileLeft && v2.profileRight) {
      angle = yaw < 0 ? 'profileLeft' : 'profileRight';
    }
    const art = v2[angle];
    if (art) {
      if (part === 'behind' && !art.behind) return null;
      const d = part === 'over' ? art.over : art.behind!;
      return (
        <g transform={`translate(0 ${Y})`}>
          <path d={d} fill={color} stroke={hLine} strokeWidth={style === 'buzz' ? 1.8 : 2.2} strokeLinejoin="round" />
          {part === 'over' && art.shade ? <path d={art.shade} fill="#FFF4D8" opacity={0.24} /> : null}
        </g>
      );
    }
  }
  const st = { fill: color, stroke: hLine, strokeWidth: 2.2, strokeLinejoin: 'round' as const };
  const flat = { fill: color };
  const path = (d: string) => <path d={d} {...st} />;
  const cap = view === 'front' ? path(CAP_FRONT) : view === 'profile' ? path(CAP_SIDE) : path(BOWL);
  const beads = (xs: number[], ys: number[], r: number) =>
    xs.flatMap((x, i) => ys.map((y, k) => <circle key={`${i}-${k}`} cx={x} cy={y} r={r - k * 0.5} {...st} />));
  const sheen =
    part === 'over' && style !== 'buzz' && style !== 'hijab' ? (
      <path
        d={view === 'profile' ? `M -10 ${Y - 56} Q 18 ${Y - 62} 36 ${Y - 46}` : `M -34 ${Y - 52} Q -10 ${Y - 64} 16 ${Y - 58}`}
        stroke="#FFF6DF"
        strokeWidth={4.5}
        strokeLinecap="round"
        fill="none"
        opacity={0.26}
      />
    ) : null;
  const layer = ((): React.ReactNode => {
  switch (style) {
    case 'long':
      if (view === 'front') {
        if (part === 'behind') {
          return path(
            `M -74 ${Y + 86} L -54 ${Y + 92} L -36 ${Y + 78} Q 0 ${Y + 50} 36 ${Y + 78} L 54 ${Y + 92} L 74 ${Y + 86} Q 84 ${Y - 72} 0 ${Y - 74} Q -84 ${Y - 72} -74 ${Y + 86} Z`,
          );
        }
        return path(
          `M -62 ${Y + 28} Q -68 ${Y - 72} -4 ${Y - 72} L 4 ${Y - 58} L 10 ${Y - 72} Q 68 ${Y - 70} 62 ${Y + 28} Q 54 ${Y - 8} 46 ${Y - 30} Q 24 ${Y - 46} 6 ${Y - 52} Q -18 ${Y - 44} -46 ${Y - 30} Q -54 ${Y - 8} -62 ${Y + 28} Z`,
        );
      }
      if (view === 'profile') return part === 'behind' ? path(`M 10 ${Y - 66} Q -84 ${Y - 66} -82 ${Y + 88} Q -56 ${Y + 96} -30 ${Y + 86} Q -30 ${Y + 10} 8 ${Y - 40} Z`) : cap;
      return part === 'over' ? path(`M -76 ${Y + 90} Q -88 ${Y - 74} 0 ${Y - 76} Q 88 ${Y - 74} 76 ${Y + 90} Q 0 ${Y + 102} -76 ${Y + 90} Z`) : null;
    case 'bun': {
      const at = view === 'profile' ? { x: -34, y: Y - 66 } : { x: 0, y: Y - 80 };
      if (view === 'back') return part === 'over' ? <g>{cap}<circle cx={at.x} cy={at.y + 20} r={24} {...st} /></g> : null;
      return part === 'behind' ? <circle cx={at.x} cy={at.y} r={24} {...st} /> : cap;
    }
    case 'buzz':
      if (part !== 'over') return null;
      if (view === 'front') return <path d={`M -60 ${Y - 12} A 62 62 0 0 1 60 ${Y - 12} Q 0 ${Y - 44} -60 ${Y - 12} Z`} {...flat} opacity={0.85} />;
      if (view === 'profile') return <path d={`M -60 ${Y + 8} Q -64 ${Y - 66} 8 ${Y - 64} Q 46 ${Y - 60} 54 ${Y - 34} Q 20 ${Y - 44} -14 ${Y - 26} Q -30 ${Y - 14} -36 ${Y + 12} Z`} {...flat} opacity={0.85} />;
      return <path d={BOWL} {...flat} opacity={0.85} />;
    case 'sidepart':
      if (part !== 'over') return null;
      if (view === 'front') return path(`M -60 ${Y - 14} Q -66 ${Y - 74} 8 ${Y - 72} Q 66 ${Y - 66} 60 ${Y - 14} Q 46 ${Y - 40} 24 ${Y - 48} L 10 ${Y - 66} Q -6 ${Y - 40} -60 ${Y - 14} Z`);
      return cap;
    case 'wavy': {
      // natural textured wavy hair crown (no detached side-puff beads that looked like pigtails on male teens!)
      if (part !== 'over' && view !== 'back') {
        if (view === 'profile') return path(`M 6 ${Y - 68} Q -74 ${Y - 68} -68 ${Y + 12} Q -54 ${Y + 26} -40 ${Y + 8} Q -36 ${Y - 18} 6 ${Y - 40} Z`);
        return path(`M -64 ${Y + 8} Q -74 ${Y - 22} -64 ${Y - 52} Q -42 ${Y - 78} 0 ${Y - 78} Q 42 ${Y - 78} 64 ${Y - 52} Q 74 ${Y - 22} 64 ${Y + 8} Q 52 ${Y + 2} 50 ${Y - 18} Q 0 ${Y - 44} -50 ${Y - 18} Q -52 ${Y + 2} -64 ${Y + 8} Z`);
      }
      if (view === 'front') return path(`M -62 ${Y - 12} Q -68 ${Y - 66} -24 ${Y - 74} Q -4 ${Y - 82} 18 ${Y - 74} Q 68 ${Y - 66} 62 ${Y - 12} Q 46 ${Y - 38} 22 ${Y - 40} Q 2 ${Y - 52} -18 ${Y - 38} Q -44 ${Y - 42} -62 ${Y - 12} Z`);
      if (view === 'profile') return path(`M -62 ${Y + 4} Q -68 ${Y - 72} 10 ${Y - 74} Q 58 ${Y - 66} 60 ${Y - 22} Q 34 ${Y - 44} 6 ${Y - 38} Q -30 ${Y - 36} -62 ${Y + 4} Z`);
      return path(`M -64 ${Y + 18} Q -76 ${Y - 72} 0 ${Y - 76} Q 76 ${Y - 72} 64 ${Y + 18} Q 28 ${Y + 34} 0 ${Y + 28} Q -28 ${Y + 34} -64 ${Y + 18} Z`);
    }
    case 'fringe':
      if (part !== 'over') return null;
      if (view === 'front') return path(`M -60 ${Y - 6} Q -62 ${Y - 70} 0 ${Y - 70} Q 62 ${Y - 70} 60 ${Y - 6} L 44 ${Y - 22} L 22 ${Y - 18} L 0 ${Y - 22} L -22 ${Y - 18} L -44 ${Y - 22} Z`);
      if (view === 'profile') return path(`M -60 ${Y + 2} Q -64 ${Y - 70} 6 ${Y - 68} Q 56 ${Y - 62} 60 ${Y - 18} L 44 ${Y - 26} L 26 ${Y - 20} Q -30 ${Y - 34} -60 ${Y + 2} Z`);
      return cap;
    case 'mohawk':
      if (part !== 'over') return null;
      if (view === 'profile') return path(`M -52 ${Y - 36} L -68 ${Y - 72} L -38 ${Y - 66} L -36 ${Y - 100} L -10 ${Y - 74} L 8 ${Y - 108} L 22 ${Y - 72} L 48 ${Y - 86} L 44 ${Y - 48} Q 0 ${Y - 70} -52 ${Y - 36} Z`);
      return path(`M -18 ${Y - 54} L -24 ${Y - 94} L -8 ${Y - 80} L -4 ${Y - 110} L 6 ${Y - 84} L 18 ${Y - 102} L 18 ${Y - 54} Q 0 ${Y - 64} -18 ${Y - 54} Z`);
    case 'dreads': {
      const strand = (x: number, k: number, len = 78) => <rect key={k} x={x - 9} y={Y - 6} width={18} height={len + (k % 2) * 8} rx={9} {...st} />;
      if (view === 'front') return part === 'behind' ? <g>{[-72, -54, 54, 72].map((x, k) => strand(x, k, 86))}</g> : cap;
      if (view === 'profile') return part === 'behind' ? <g>{[-74, -58, -42].map((x, k) => strand(x, k, 86))}</g> : cap;
      return part === 'over' ? <g>{path(BOWL)}{[-48, -24, 0, 24, 48].map((x, k) => strand(x, k, 90))}</g> : null;
    }
    case 'braids': {
      const ys = range(Y + 24, Y + 104, 18);
      if (part === 'behind') return null;
      if (view === 'front') return <g>{cap}{beads([-60, 60], ys, 11)}</g>;
      if (view === 'profile') return <g>{cap}{beads([-54], ys, 11)}</g>;
      return <g>{path(BOWL)}{beads([-18, 18], ys, 11)}</g>;
    }
    case 'hijab': {
      if (view === 'front') {
        const outer = `M -78 ${Y + 86} Q -90 ${Y - 80} 0 ${Y - 82} Q 90 ${Y - 80} 78 ${Y + 86} Q 0 ${Y + 104} -78 ${Y + 86} Z`;
        if (part === 'behind') return path(outer);
        return <path d={`${outer} M -46 ${Y + 2} a 46 54 0 1 0 92 0 a 46 54 0 1 0 -92 0 Z`} fillRule="evenodd" {...st} />;
      }
      if (view === 'profile') return part === 'over' ? path(`M 54 ${Y - 46} Q 30 ${Y - 88} -14 ${Y - 84} Q -82 ${Y - 76} -80 ${Y + 12} Q -78 ${Y + 76} -30 ${Y + 90} L 36 ${Y + 84} Q 10 ${Y + 62} 8 ${Y + 20} Q 10 ${Y - 30} 54 ${Y - 46} Z`) : null;
      return part === 'over' ? path(`M -78 ${Y + 88} Q -90 ${Y - 80} 0 ${Y - 82} Q 90 ${Y - 80} 78 ${Y + 88} Q 0 ${Y + 106} -78 ${Y + 88} Z`) : null;
    }
    case 'braided-bun': {
      // a high braided bun (three stacked braid lobes) with loose strands down the temples
      const top = view === 'profile' ? { x: -18, y: Y - 92 } : { x: 0, y: Y - 98 };
      const braid = (
        <g>
          {[0, 1, 2].map((k) => <ellipse key={k} cx={top.x + (k - 1) * 3} cy={top.y + 22 - k * 16} rx={26 - k * 4} ry={13} {...st} />)}
          {[0, 1, 2].map((k) => <path key={`l${k}`} d={`M ${top.x - 14 + k * 3} ${top.y + 18 - k * 16} q 14 -8 28 0`} stroke={line} strokeWidth={2.5} fill="none" opacity={0.6} />)}
        </g>
      );
      const strands =
        view === 'front' ? (
          <g>
            {path(`M -56 ${Y - 30} Q -72 ${Y + 10} -60 ${Y + 52} Q -54 ${Y + 20} -48 ${Y - 20} Z`)}
            {path(`M 56 ${Y - 30} Q 72 ${Y + 10} 60 ${Y + 52} Q 54 ${Y + 20} 48 ${Y - 20} Z`)}
          </g>
        ) : view === 'profile' ? (
          path(`M 8 ${Y - 42} Q 20 ${Y - 2} 12 ${Y + 42} Q 6 ${Y + 8} 2 ${Y - 32} Z`)
        ) : null;
      if (part === 'behind') return view === 'back' ? null : braid;
      return view === 'back' ? <g>{path(BOWL)}{braid}</g> : <g>{cap}{strands}</g>;
    }
    case 'shag': {
      // a layered mid-length cut: jagged ends at the jaw, a choppy fringe
      if (view === 'front') {
        if (part === 'behind') return path(`M -72 ${Y + 52} L -62 ${Y + 38} L -68 ${Y + 24} Q -86 ${Y - 74} 0 ${Y - 76} Q 86 ${Y - 74} 68 ${Y + 24} L 62 ${Y + 38} L 72 ${Y + 52} L 52 ${Y + 46} L 40 ${Y + 58} Q 0 ${Y + 40} -40 ${Y + 58} L -52 ${Y + 46} Z`);
        return path(`M -62 ${Y - 4} Q -64 ${Y - 72} 0 ${Y - 72} Q 64 ${Y - 72} 62 ${Y - 4} L 48 ${Y - 20} L 34 ${Y - 12} L 18 ${Y - 24} L 2 ${Y - 14} L -14 ${Y - 24} L -30 ${Y - 12} L -46 ${Y - 22} Z`);
      }
      if (view === 'profile') return part === 'behind' ? path(`M 8 ${Y - 66} Q -84 ${Y - 66} -80 ${Y + 46} L -64 ${Y + 38} L -56 ${Y + 54} L -38 ${Y + 40} Q -30 ${Y} 8 ${Y - 40} Z`) : cap;
      return part === 'over' ? path(`M -74 ${Y + 54} Q -88 ${Y - 74} 0 ${Y - 76} Q 88 ${Y - 74} 74 ${Y + 54} L 52 ${Y + 46} L 30 ${Y + 60} L 0 ${Y + 48} L -30 ${Y + 60} L -52 ${Y + 46} Z`) : null;
    }
    case 'fade': {
      // modern tapered skin-fade with a crisp textured crop on top
      if (part !== 'over') return null;
      if (view === 'front') {
        return (
          <g>
            <path d={`M -59 ${Y - 8} A 61 61 0 0 1 59 ${Y - 8} Q 34 ${Y - 40} 0 ${Y - 42} Q -34 ${Y - 40} -59 ${Y - 8} Z`} {...flat} opacity={0.42} />
            {path(`M -48 ${Y - 38} Q -50 ${Y - 76} 0 ${Y - 78} Q 50 ${Y - 76} 48 ${Y - 38} Q 24 ${Y - 48} 0 ${Y - 46} Q -24 ${Y - 48} -48 ${Y - 38} Z`)}
          </g>
        );
      }
      if (view === 'profile') {
        return (
          <g>
            <path d={`M -59 ${Y + 4} Q -63 ${Y - 64} 8 ${Y - 64} Q 46 ${Y - 60} 54 ${Y - 34} Q 20 ${Y - 44} -14 ${Y - 28} Q -32 ${Y - 14} -38 ${Y + 8} Z`} {...flat} opacity={0.42} />
            {path(`M -52 ${Y - 28} Q -54 ${Y - 74} 8 ${Y - 76} Q 50 ${Y - 74} 54 ${Y - 38} Q 26 ${Y - 48} -10 ${Y - 42} Q -36 ${Y - 38} -52 ${Y - 28} Z`)}
          </g>
        );
      }
      return (
        <g>
          <path d={BOWL} {...flat} opacity={0.42} />
          {path(`M -56 ${Y - 22} A 60 60 0 0 1 56 ${Y - 22} Q 0 ${Y - 10} -56 ${Y - 22} Z`)}
        </g>
      );
    }
    case 'waves': {
      // flowing medium-long layered waves framing the face
      if (view === 'front') {
        if (part === 'behind') {
          return path(
            `M -72 ${Y + 62} Q -84 ${Y + 26} -68 ${Y - 10} Q -82 ${Y - 72} 0 ${Y - 76} Q 82 ${Y - 72} 68 ${Y - 10} Q 84 ${Y + 26} 72 ${Y + 62} Q 52 ${Y + 76} 36 ${Y + 56} Q 0 ${Y + 46} -36 ${Y + 56} Q -52 ${Y + 76} -72 ${Y + 62} Z`,
          );
        }
        return path(
          `M -62 ${Y + 14} Q -68 ${Y - 72} -6 ${Y - 72} Q 68 ${Y - 72} 62 ${Y + 14} Q 52 ${Y - 18} 38 ${Y - 34} Q 14 ${Y - 42} -6 ${Y - 54} Q -26 ${Y - 40} -44 ${Y - 30} Q -54 ${Y - 14} -62 ${Y + 14} Z`,
        );
      }
      if (view === 'profile') {
        if (part === 'behind') {
          return path(`M 10 ${Y - 68} Q -82 ${Y - 66} -76 ${Y - 2} Q -88 ${Y + 34} -68 ${Y + 66} Q -46 ${Y + 76} -28 ${Y + 58} Q -34 ${Y + 14} 8 ${Y - 38} Z`);
        }
        return cap;
      }
      return part === 'over' ? (
        <g>
          {path(`M -74 ${Y + 64} Q -86 ${Y + 26} -72 ${Y - 12} Q -84 ${Y - 74} 0 ${Y - 76} Q 84 ${Y - 74} 72 ${Y - 12} Q 86 ${Y + 26} 74 ${Y + 64} Q 42 ${Y + 78} 0 ${Y + 70} Q -42 ${Y + 78} -74 ${Y + 64} Z`)}
          <path d={`M -44 ${Y + 10} Q -24 ${Y + 24} 0 ${Y + 12} Q 24 ${Y + 24} 44 ${Y + 10}`} stroke={line} strokeWidth={2.5} fill="none" opacity={0.45} strokeLinecap="round" />
        </g>
      ) : null;
    }
    case 'afro': {
      // voluminous sculpted afro with subtle organic cloud silhouette
      if (view === 'front') {
        if (part === 'behind') {
          return path(
            `M -76 ${Y + 16} Q -96 ${Y - 14} -82 ${Y - 46} Q -76 ${Y - 84} -40 ${Y - 90} Q 0 ${Y - 106} 40 ${Y - 90} Q 76 ${Y - 84} 82 ${Y - 46} Q 96 ${Y - 14} 76 ${Y + 16} Q 52 ${Y + 34} 0 ${Y + 28} Q -52 ${Y + 34} -76 ${Y + 16} Z`,
          );
        }
        return path(`M -58 ${Y - 18} Q -54 ${Y - 64} 0 ${Y - 68} Q 54 ${Y - 64} 58 ${Y - 18} Q 32 ${Y - 42} 0 ${Y - 44} Q -32 ${Y - 42} -58 ${Y - 18} Z`);
      }
      if (view === 'profile') {
        if (part === 'behind') {
          return path(
            `M -74 ${Y + 22} Q -98 ${Y - 12} -86 ${Y - 48} Q -76 ${Y - 88} -30 ${Y - 94} Q 14 ${Y - 102} 44 ${Y - 76} Q 64 ${Y - 56} 58 ${Y - 26} Q 20 ${Y - 40} -18 ${Y - 20} Q -42 ${Y + 20} -74 ${Y + 22} Z`,
          );
        }
        return path(`M -56 ${Y - 6} Q -56 ${Y - 66} 8 ${Y - 68} Q 54 ${Y - 62} 56 ${Y - 26} Q 26 ${Y - 44} -4 ${Y - 36} Q -34 ${Y - 32} -56 ${Y - 6} Z`);
      }
      return part === 'over'
        ? path(
            `M -78 ${Y + 24} Q -98 ${Y - 10} -84 ${Y - 46} Q -78 ${Y - 86} -40 ${Y - 92} Q 0 ${Y - 108} 40 ${Y - 92} Q 78 ${Y - 86} 84 ${Y - 46} Q 98 ${Y - 10} 78 ${Y + 24} Q 42 ${Y + 46} 0 ${Y + 44} Q -42 ${Y + 46} -78 ${Y + 24} Z`,
          )
        : null;
    }
    case 'high-bun': {
      // sleek pulled-back hair with a tall top-knot bun and wispy temple strands
      const at = view === 'profile' ? { x: -20, y: Y - 88 } : { x: 0, y: Y - 92 };
      const knot = (
        <g>
          <ellipse cx={at.x} cy={at.y} rx={27} ry={23} {...st} />
          <rect x={at.x - 19} y={at.y + 16} width={38} height={8} rx={4} fill={line} opacity={0.85} />
        </g>
      );
      if (view === 'back') return part === 'over' ? <g>{path(BOWL)}{knot}</g> : null;
      if (part === 'behind') return knot;
      const wisps =
        view === 'front' ? (
          <g>
            {path(`M -58 ${Y - 22} Q -68 ${Y + 2} -58 ${Y + 26} Q -54 ${Y + 4} -50 ${Y - 18} Z`)}
            {path(`M 58 ${Y - 22} Q 68 ${Y + 2} 58 ${Y + 26} Q 54 ${Y + 4} 50 ${Y - 18} Z`)}
          </g>
        ) : (
          path(`M 8 ${Y - 38} Q 18 ${Y - 6} 10 ${Y + 22} Q 5 ${Y - 2} 2 ${Y - 30} Z`)
        );
      return <g>{cap}{wisps}</g>;
    }
    case 'undercut': {
      // shaved tapered sides with a bold sweeping longer top section
      if (part !== 'over') return null;
      if (view === 'front') {
        return (
          <g>
            <path d={`M -59 ${Y - 10} A 61 61 0 0 1 59 ${Y - 10} Q 0 ${Y - 42} -59 ${Y - 10} Z`} {...flat} opacity={0.34} />
            {path(`M -52 ${Y - 34} Q -56 ${Y - 82} 8 ${Y - 84} Q 62 ${Y - 82} 64 ${Y - 34} Q 40 ${Y - 52} 6 ${Y - 52} Q -24 ${Y - 52} -52 ${Y - 34} Z`)}
          </g>
        );
      }
      if (view === 'profile') {
        return (
          <g>
            <path d={`M -59 ${Y + 4} Q -63 ${Y - 64} 8 ${Y - 64} Q 46 ${Y - 60} 54 ${Y - 34} Q 18 ${Y - 44} -14 ${Y - 26} Q -32 ${Y - 12} -38 ${Y + 8} Z`} {...flat} opacity={0.34} />
            {path(`M -58 ${Y - 30} Q -60 ${Y - 80} 10 ${Y - 82} Q 64 ${Y - 80} 68 ${Y - 42} Q 38 ${Y - 56} -8 ${Y - 48} Q -38 ${Y - 44} -58 ${Y - 30} Z`)}
          </g>
        );
      }
      return (
        <g>
          <path d={BOWL} {...flat} opacity={0.34} />
          {path(`M -56 ${Y - 22} Q -60 ${Y - 78} 0 ${Y - 80} Q 60 ${Y - 78} 56 ${Y - 22} Q 0 ${Y - 10} -56 ${Y - 22} Z`)}
        </g>
      );
    }
    case 'curtain': {
      // middle-parted curtain bangs with soft sweeping arcs framing the forehead
      if (view === 'front') {
        if (part === 'behind') {
          return path(`M -66 ${Y + 14} Q -74 ${Y - 56} 0 ${Y - 72} Q 74 ${Y - 56} 66 ${Y + 14} Q 48 ${Y + 20} 44 ${Y - 12} L -44 ${Y - 12} Q -48 ${Y + 20} -66 ${Y + 14} Z`);
        }
        return (
          <g>
            {path(`M -62 ${Y + 6} Q -66 ${Y - 74} 0 ${Y - 72} Q -10 ${Y - 36} -38 ${Y - 14} Q -52 ${Y - 4} -62 ${Y + 6} Z`)}
            {path(`M 62 ${Y + 6} Q 66 ${Y - 74} 0 ${Y - 72} Q 10 ${Y - 36} 38 ${Y - 14} Q 52 ${Y - 4} 62 ${Y + 6} Z`)}
          </g>
        );
      }
      if (view === 'profile') {
        if (part === 'behind') {
          return path(`M -58 ${Y + 14} Q -72 ${Y - 58} 6 ${Y - 70} Q -20 ${Y - 28} -40 ${Y + 16} Z`);
        }
        return path(`M -58 ${Y + 2} Q -64 ${Y - 72} 8 ${Y - 72} Q 58 ${Y - 68} 62 ${Y - 16} Q 46 ${Y - 34} 28 ${Y - 18} Q 16 ${Y - 42} -14 ${Y - 38} Q -40 ${Y - 34} -58 ${Y + 2} Z`);
      }
      return part === 'over' ? path(`M -64 ${Y + 22} A 64 64 0 1 1 64 ${Y + 22} Q 38 ${Y + 48} 0 ${Y + 46} Q -38 ${Y + 48} -64 ${Y + 22} Z`) : null;
    }
    case 'quiff': {
      // voluminous swept-up front quiff with neat tapered sides
      if (part !== 'over') return null;
      if (view === 'front') {
        return path(`M -58 ${Y - 18} Q -62 ${Y - 68} -18 ${Y - 74} Q 10 ${Y - 98} 48 ${Y - 82} Q 68 ${Y - 68} 58 ${Y - 18} Q 40 ${Y - 44} 6 ${Y - 46} Q -30 ${Y - 46} -58 ${Y - 18} Z`);
      }
      if (view === 'profile') {
        return path(`M -58 ${Y + 2} Q -64 ${Y - 68} 0 ${Y - 72} Q 34 ${Y - 96} 66 ${Y - 74} Q 76 ${Y - 58} 56 ${Y - 36} Q 30 ${Y - 50} -4 ${Y - 42} Q -34 ${Y - 38} -58 ${Y + 2} Z`);
      }
      return (
        <g>
          {path(BOWL)}
          {path(`M -46 ${Y - 46} Q 0 ${Y - 88} 46 ${Y - 46} Q 0 ${Y - 60} -46 ${Y - 46} Z`)}
        </g>
      );
    }
    default:
      return null;
  }
  })();
  if (!layer) return null;
  return sheen ? <g>{layer}{sheen}</g> : <>{layer}</>;
};
