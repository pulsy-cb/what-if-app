// Declarative room recipes using Polyfork .mjs assets (real-world meters, natural palettes, zero floating objects!)

export const CLASSROOM_RECIPE = {
  name: 'classroom',
  size: [5.6, 5.2], // 5.6m wide x 5.2m deep
  shell: { wallColor: '#D5E0D3', floorColor: '#C9A882', trimColor: '#85674B', windowWall: 'east' },
  items: [
    // North wall (-Z): Teaching Board + Wall Clock + Teacher's Desk (east side, clear of door!) + Chair + Globe
    { id: 'board', asset: 'teaching-board-7ba611', againstWall: 'north', align: 'center', margin: 0.01, isWallFixture: true },
    { id: 'clock', asset: 'wall-clock-0c555c', againstWall: 'north', align: 'right', offset: -0.25, margin: 0.01, isWallFixture: true },
    { id: 'teacher_desk', asset: 'teacher-s-desk-381eeb', role: 'surface', x: 1.35, z: -1.35, rotY: Math.PI },
    { id: 'teacher_chair', asset: 'task-chair-ccd944', role: 'seat', inFrontOf: 'teacher_desk', gap: 0.14 },
    { id: 'globe', asset: 'classroom-globe-16a96e', onSurfaceOf: 'teacher_desk', dx: 0.42, dz: -0.08 },

    // West wall (-X): Door + Lockers + Cubby + Bin
    { id: 'door', asset: 'school-door-set-2523aa', role: 'door', againstWall: 'west', align: 'north', offset: 0.25, margin: 0.01 },
    { id: 'lockers', asset: 'locker-bank-1784b8', role: 'door', nextTo: 'door', side: 'left', gap: 0.28 },
    { id: 'cubby', asset: 'tray-cubby-unit-87c1e4', nextTo: 'lockers', side: 'left', gap: 0.18 },
    { id: 'bin', asset: 'wastepaper-bin-8f76b5', nextTo: 'cubby', side: 'left', gap: 0.16 },

    // South wall (+Z): Wall Display Board
    { id: 'display_board', asset: 'wall-display-board-626293', againstWall: 'south', align: 'center', margin: 0.01, isWallFixture: true },

    // Student desks (rotY=0 -> open side faces +Z South; chairs inFrontOf -> face -Z North toward board!)
    { id: 'desk_fl', asset: 'pupil-table-1eebd1', role: 'surface', x: -0.85, z: -0.25, rotY: 0 },
    { id: 'chair_fl', asset: 'stacking-pupil-chair-738aac', role: 'seat', inFrontOf: 'desk_fl', gap: 0.08 },

    { id: 'desk_fr', asset: 'pupil-table-1eebd1', role: 'surface', x: 0.95, z: -0.25, rotY: 0 },
    { id: 'chair_fr', asset: 'stacking-pupil-chair-738aac', role: 'seat', inFrontOf: 'desk_fr', gap: 0.08 },

    { id: 'desk_bl', asset: 'pupil-table-1eebd1', role: 'surface', x: -0.85, z: 1.25, rotY: 0 },
    { id: 'chair_bl', asset: 'stacking-pupil-chair-738aac', role: 'seat', inFrontOf: 'desk_bl', gap: 0.08 },

    { id: 'desk_br', asset: 'pupil-table-1eebd1', role: 'surface', x: 0.95, z: 1.25, rotY: 0 },
    { id: 'chair_br', asset: 'stacking-pupil-chair-738aac', role: 'seat', inFrontOf: 'desk_br', gap: 0.08 },

    // Dynamic Physics Props (spawned ONLY at drop frame so nothing ever floats in mid-air!)
    { id: 'books_drop', asset: 'exercise-book-stack-266d9d', dynamic: true, spawnFrame: 92, x: -0.85, y: 1.02, z: -0.25, rotY: 0.28, linvel: [0.0, -1.35, 0.0], angvel: [0.2, 0.3, -0.1] },
    { id: 'backpack_drop', asset: 'pupil-backpack-d9b5fb', dynamic: true, spawnFrame: 104, x: 0.16, y: 0.80, z: -0.15, rotY: -0.35, linvel: [0.12, -1.10, 0.06], angvel: [0.5, -0.4, 0.6] },
  ],
};

export const BEDROOM_RECIPE = {
  name: 'bedroom',
  size: [4.6, 4.2], // 4.6m wide x 4.2m deep
  shell: { wallColor: '#ECE5DC', floorColor: '#CCB18F', trimColor: '#7D6248', windowWall: 'east' },
  items: [
    // North wall (-Z): Bed + Nightstand + Lamp + Wardrobe
    { id: 'bed', asset: 'bed-6e10e8', role: 'bed', againstWall: 'north', align: 'right', offset: -0.15, margin: 0.05, params: { colorway: 'sage-linen', lived_in: 0.45 } },
    { id: 'nightstand', asset: 'bedside-table-740c6b', role: 'surface', nextTo: 'bed', side: 'left', gap: 0.14 },
    { id: 'table_lamp', asset: 'table-lamp-e25998', onSurfaceOf: 'nightstand', dx: 0, dz: 0 },
    { id: 'wardrobe', asset: 'wardrobe-f3b2f2', againstWall: 'north', align: 'left', offset: 0.10, margin: 0.05 },

    // Center rug
    { id: 'rug', asset: 'area-rug-5c56e2', isFloorFlat: true, x: 0.15, y: 0.0, z: 0.35, rotY: 0 },

    // West wall (-X): Desk + Office Chair + Laptop + Mug + Plant + Wall Shelf (mounted at 1.42m!)
    { id: 'desk', asset: 'sit-stand-desk-3ff7b8', role: 'surface', againstWall: 'west', align: 'south', offset: -0.15, margin: 0.05 },
    { id: 'office_chair', asset: 'office-chair-7c9874', role: 'seat', inFrontOf: 'desk', gap: 0.14 },
    { id: 'laptop', asset: 'laptop-e775ba', onSurfaceOf: 'desk', dx: -0.05, dz: 0.04, rotY: 0 },
    { id: 'desk_mug', asset: 'office-mug-8afee0', onSurfaceOf: 'desk', dx: -0.40, dz: 0.12, rotY: 0.4 },
    { id: 'plant', asset: 'pastel-flowering-plant-d16a03', onSurfaceOf: 'desk', dx: 0.52, dz: -0.16 },
    { id: 'wall_shelf', asset: 'bookshelf-5e881a', againstWall: 'west', align: 'south', offset: -0.55, margin: 0.01, isWallFixture: true, mountY: 1.42 },

    // South & East walls: Door + Tall Floor Bookcase + Floor Lamp
    { id: 'door', asset: 'school-door-set-2523aa', role: 'door', againstWall: 'south', align: 'left', offset: 0.15, margin: 0.01 },
    { id: 'bookcase', asset: 'alcove-bookcase-83894d', againstWall: 'south', align: 'right', offset: -0.20, margin: 0.04 },
    { id: 'floor_lamp', asset: 'arc-floor-lamp-fa0b5f', againstWall: 'east', align: 'south', offset: -0.95, margin: 0.14 },

    // Dynamic Physics Props tossed onto center of duvet (zero sky freeze, zero mattress clipping!)
    { id: 'bed_backpack', asset: 'pupil-backpack-d9b5fb', dynamic: true, spawnFrame: 88, x: 1.15, y: 0.96, z: -0.02, rotY: -0.45, linvel: [0.35, -0.75, -1.25], angvel: [-0.8, 0.25, -0.4] },
    { id: 'phone_drop', asset: 'smartphone-5f05e5', dynamic: true, spawnFrame: 98, x: 1.62, y: 0.90, z: -0.18, rotY: 0.50, linvel: [-0.10, -1.00, -0.55], angvel: [0.3, 0.2, -0.2] },
  ],
};
